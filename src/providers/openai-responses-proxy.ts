import { Context } from "hono"
import {
    handleStreamResponse,
    checkoutResponsesUsageData,
} from "./shared/responses-stream-utils"
import { buildPrefixedTargetUrl } from "./shared/prefixed-target-url"
import {
    buildUpstreamRequestHeaders,
    OPENAI_COMPAT_UPSTREAM_HEADER_ALLOWLIST,
} from "./shared/upstream-request-headers"
import {
    convertChatRequestToResponses,
    convertResponsesToChat,
    isChatCompletionsPath,
    transformResponsesStreamToChat,
} from "./shared/chat-to-responses"

const buildProxyRequest = (
    request: Request,
    reqJson: any,
    config: ChannelConfig,
    upstreamPath: string
): Request => {
    const targetUrl = buildPrefixedTargetUrl(config.endpoint, upstreamPath)
    const apiKey = config.api_key || ""

    const targetHeaders = buildUpstreamRequestHeaders(request, {
        allowHeaders: OPENAI_COMPAT_UPSTREAM_HEADER_ALLOWLIST,
        overrideHeaders: {
            Authorization: `Bearer ${apiKey}`,
        },
    })

    return new Request(targetUrl, {
        method: request.method,
        headers: targetHeaders,
        body: JSON.stringify(reqJson),
    })
}

export default {
    async fetch(
        c: Context<HonoCustomType>,
        config: ChannelConfig,
        requestBody: any,
        saveUsage: (usage: Usage) => Promise<void>,
        trackingState: RequestTrackingState,
    ): Promise<Response> {
        const { stream } = requestBody
        // Chat-completions requests on a Responses channel are translated
        // to the upstream Responses API and back; /v1/responses passes through.
        const pathname = new URL(c.req.url).pathname
        const translateChat = isChatCompletionsPath(pathname)
        const upstreamPath = translateChat ? "/v1/responses" : pathname
        const upstreamBody = translateChat
            ? convertChatRequestToResponses(requestBody)
            : requestBody

        const proxyRequest = buildProxyRequest(c.req.raw, upstreamBody, config, upstreamPath)
        const response = await fetch(proxyRequest, { signal: AbortSignal.any([c.req.raw.signal, AbortSignal.timeout(180_000)]) })
        trackingState.upstreamStatus = response.status

        if (stream) {
            if (!response.ok || !response.body) {
                return response
            }

            const [streamForClient, streamForServer] = response.body.tee()
            c.executionCtx.waitUntil(
                handleStreamResponse(c, streamForServer, upstreamBody, saveUsage).catch((error) => {
                    console.warn("Failed to track usage from upstream stream:", error)
                })
            )
            const clientBody = translateChat
                ? transformResponsesStreamToChat(
                    streamForClient,
                    requestBody.model || "",
                    Boolean(requestBody.stream_options?.include_usage),
                )
                : streamForClient
            const streamHeaders = new Headers(response.headers);
            streamHeaders.delete("content-length");
            streamHeaders.delete("content-encoding");
            streamHeaders.delete("set-cookie");
            return new Response(clientBody, {
                headers: streamHeaders,
                status: response.status,
                statusText: response.statusText,
            })
        }

        if (response.ok) {
            await checkoutResponsesUsageData(saveUsage, response, upstreamBody)
            if (translateChat) {
                try {
                    const responseJson = await response.clone().json()
                    return Response.json(
                        convertResponsesToChat(responseJson, requestBody.model || ""),
                        { status: response.status }
                    )
                } catch (error) {
                    console.error("Failed to translate Responses reply to chat shape:", error)
                }
            }
        }

        return response
    }
}
