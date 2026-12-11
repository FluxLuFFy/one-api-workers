import { Context } from "hono"
import { checkoutUsageData, handleStreamResponse } from "./shared/openai-stream-utils"
import { buildPrefixedTargetUrl } from "./shared/prefixed-target-url"
import {
    convertResponsesRequestToChat,
    convertChatToResponses,
    isResponsesPath,
    transformChatStreamToResponses,
} from "./shared/responses-to-chat"
import {
    buildUpstreamRequestHeaders,
    OPENAI_COMPAT_UPSTREAM_HEADER_ALLOWLIST,
} from "./shared/upstream-request-headers"

const buildProxyRequest = (
    request: Request,
    reqJson: any,
    config: ChannelConfig,
    upstreamPath?: string
): Request => {
    const url = new URL(request.url)
    const targetUrl = buildPrefixedTargetUrl(config.endpoint, upstreamPath || url.pathname, "/v1", config.type)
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
        const pathname = new URL(c.req.url).pathname;
        const isAudioSpeech = pathname.endsWith("/audio/speech");
        const translateResponses = isResponsesPath(pathname);
        const upstreamBody = translateResponses ? convertResponsesRequestToChat(requestBody) : requestBody;
        const stream = upstreamBody.stream === true && !isAudioSpeech;

        if (stream) {
            upstreamBody.stream_options = {
                ...(upstreamBody.stream_options || {}),
                include_usage: true,
            }
        }

        const proxyRequest = buildProxyRequest(c.req.raw, upstreamBody, config,
            translateResponses ? "/v1/chat/completions" : undefined)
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
            const streamHeaders = new Headers(response.headers);
            streamHeaders.delete("content-length");
            streamHeaders.delete("content-encoding");
            streamHeaders.delete("set-cookie");
            const clientStream = translateResponses
                ? transformChatStreamToResponses(streamForClient, requestBody.model || "")
                : streamForClient;
            return new Response(clientStream, {
                headers: streamHeaders,
                status: response.status,
                statusText: response.statusText,
            })
        }

        if (response.ok) {
            await checkoutUsageData(saveUsage, response, upstreamBody)
            if (translateResponses) {
                try {
                    const chatJson = await response.clone().json()
                    return Response.json(convertChatToResponses(chatJson, requestBody.model || ""), { status: response.status })
                } catch (error) {
                    console.error("Failed to translate chat reply to responses shape:", error)
                }
            }
        }

        return response
    }
}
