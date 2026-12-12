import { Context } from "hono";

import {
    MAX_CHANNEL_FALLBACKS,
    MAX_CHANNEL_RETRIES,
    enabledEndpoints,
    normalizeChannelConfig,
    orderEndpointsForAttempt,
} from "../../channel-config";
import {
    getEndpointHealth,
    recordEndpointFailure,
    recordEndpointSuccess,
} from "../../endpoint-health";
import {
    summarizeErrorFromResponse,
    summarizeErrorFromUnknown,
} from "../../analytics/usage-logger";
import {
    pickHighestPriorityChannel,
    ResolvedChannelCandidate,
} from "./channel-resolver";
import {
    getProvider,
    ProviderFetch,
} from "./provider-registry";

const RETRYABLE_STATUS_CODES = new Set([401, 403, 408, 409, 429, 500, 502, 503, 504, 529]);
// Channel-dead statuses: don't retry same channel, but do fall back.
const FALLBACK_ONLY_STATUS_CODES = new Set([402, 404, 422]);

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const backoffMs = (attemptIndex: number, response?: Response): number => {
    const retryAfter = Number(response?.headers.get("retry-after"));
    if (Number.isFinite(retryAfter) && retryAfter > 0) {
        return Math.min(retryAfter * 1000, 10_000);
    }
    return Math.min(300 * 2 ** attemptIndex, 5_000) + Math.random() * 200;
};

type ChannelExecutionResult = {
    response: Response
    shouldFallback: boolean
    errorCode: string
    errorSummary?: string
}

const cloneRequestBody = <T>(requestBody: T): T => {
    if (requestBody == null) {
        return requestBody;
    }

    return JSON.parse(JSON.stringify(requestBody)) as T;
};

const getModelDefaultParams = (
    mapping: ChannelModelMapping
): Record<string, unknown> | null => {
    const defaultParams = mapping.default_params;
    if (!defaultParams || typeof defaultParams !== "object" || Array.isArray(defaultParams)) {
        return null;
    }

    return defaultParams;
};

const buildChannelRequestBody = (
    requestBody: any,
    channel: ResolvedChannelCandidate
) => {
    const runtimeRequestBody = cloneRequestBody(requestBody);
    if (runtimeRequestBody && typeof runtimeRequestBody === "object") {
        const defaultParams = getModelDefaultParams(channel.mapping);
        const mergedRequestBody = defaultParams
            ? {
                ...cloneRequestBody(defaultParams),
                ...runtimeRequestBody,
            }
            : runtimeRequestBody;

        mergedRequestBody.model = channel.mapping.id;
        return mergedRequestBody;
    }
    return runtimeRequestBody;
};

const shouldRetryResponse = (response: Response): boolean => {
    return RETRYABLE_STATUS_CODES.has(response.status);
};

const discardResponse = async (response: Response): Promise<void> => {
    try {
        await response.body?.cancel();
    } catch (error) {
        console.warn("Failed to cancel upstream response body:", error);
    }
};

const pickNextFallbackChannel = (
    channels: ResolvedChannelCandidate[],
    attemptedChannelKeys: Set<string>
): ResolvedChannelCandidate | null => {
    const remainingChannels = channels.filter((channel) => {
        return !attemptedChannelKeys.has(channel.key);
    });

    if (remainingChannels.length === 0) {
        return null;
    }

    return pickHighestPriorityChannel(remainingChannels);
};

// Multi-endpoint failover: try the channel's endpoints in configured order
// (healthy first, cooling last by earliest expiry). On 429/401/403 — and
// other retryable/fallback statuses or network errors — the endpoint is
// marked cooling-down and the next endpoint is tried immediately, then the
// next channel. Failover happens only before a successful response is
// returned, so a stream is never duplicated mid-flight.
const executeChannelWithRetries = async (
    c: Context<HonoCustomType>,
    channel: ResolvedChannelCandidate,
    requestBody: any,
    saveUsage: (usage: Usage) => Promise<void>,
    trackingState: RequestTrackingState,
    provider: ProviderFetch,
): Promise<ChannelExecutionResult> => {
    const normalizedConfig = normalizeChannelConfig(channel.config);
    const endpoints = enabledEndpoints(normalizedConfig);

    if (endpoints.length === 0) {
        const errorSummary = "Channel endpoints/API keys not configured";
        trackingState.upstreamStatus = 0;
        trackingState.errorSummary = errorSummary;
        return {
            response: c.json({ error: { message: errorSummary, type: "server_error", code: "channel_keys_missing" } }, 500),
            shouldFallback: true,
            errorCode: "channel_keys_missing",
            errorSummary,
        };
    }

    const health = await getEndpointHealth(c, channel.key);
    const ordered = orderEndpointsForAttempt(endpoints, health);
    // Single endpoint keeps legacy auto-retry; multi-endpoint channels
    // fail over across endpoints instead of hammering one.
    const attempts: ChannelEndpoint[] = ordered.length === 1 && normalizedConfig.auto_retry
        ? Array.from({ length: 1 + MAX_CHANNEL_RETRIES }, () => ordered[0])
        : ordered;

    let lastResult: ChannelExecutionResult | null = null;

    for (let attemptIndex = 0; attemptIndex < attempts.length; attemptIndex += 1) {
        const entry = attempts[attemptIndex];
        const hasNextAttempt = attemptIndex < attempts.length - 1;
        try {
            const runtimeConfig: ChannelConfig = {
                ...normalizedConfig,
                endpoint: entry.endpoint,
                endpoints: [entry],
                api_key: entry.api_key,
                api_keys: [entry.api_key],
            };
            const response = await provider(
                c,
                runtimeConfig,
                buildChannelRequestBody(requestBody, channel),
                saveUsage,
                trackingState,
            );

            if (response.ok) {
                try {
                    c.executionCtx.waitUntil(recordEndpointSuccess(c, channel.key, entry.id));
                } catch { await recordEndpointSuccess(c, channel.key, entry.id); }
                return { response, shouldFallback: false, errorCode: "" };
            }

            const switchable = shouldRetryResponse(response)
                || FALLBACK_ONLY_STATUS_CODES.has(response.status);
            const errorSummary = await summarizeErrorFromResponse(response);
            trackingState.errorSummary = errorSummary;
            trackingState.upstreamStatus = response.status;

            if (!switchable) {
                // Request-level error (bad params etc.): another endpoint
                // would fail the same way; return as-is.
                return {
                    response,
                    shouldFallback: false,
                    errorCode: `http_${response.status}`,
                    errorSummary,
                };
            }

            await recordEndpointFailure(
                c, channel.key, entry.id, response.status, errorSummary,
                response.headers.get("retry-after"),
            );
            lastResult = {
                response,
                shouldFallback: true,
                errorCode: `http_${response.status}`,
                errorSummary,
            };

            console.warn(
                `Endpoint failover: channel "${normalizedConfig.name || channel.key}" `
                + `endpoint "${entry.label || entry.id}" status ${response.status}`
                + (hasNextAttempt ? ", switching to next endpoint" : ", no endpoints left")
            );
            if (!hasNextAttempt) return lastResult;
            await discardResponse(response);
            trackingState.retryCount += 1;
            // 429/401/403 switch immediately; 5xx gets a short backoff.
            if (response.status >= 500) await sleep(backoffMs(attemptIndex, response));
        } catch (error) {
            const errorSummary = summarizeErrorFromUnknown(error);
            trackingState.upstreamStatus = 0;
            trackingState.errorSummary = errorSummary;
            await recordEndpointFailure(c, channel.key, entry.id, 0, errorSummary);
            const message = error instanceof Error ? error.message : "Unknown upstream error";
            lastResult = {
                response: c.json(
                    { error: { message: `Upstream request failed: ${message}`, type: "server_error", code: "upstream_exception" } },
                    502,
                ),
                shouldFallback: true,
                errorCode: "upstream_exception",
                errorSummary,
            };
            console.warn(
                `Endpoint failover: channel "${normalizedConfig.name || channel.key}" `
                + `endpoint "${entry.label || entry.id}" network error`
                + (hasNextAttempt ? ", switching to next endpoint" : ", no endpoints left")
            );
            if (!hasNextAttempt) return lastResult;
            trackingState.retryCount += 1;
            await sleep(backoffMs(attemptIndex));
        }
    }

    return lastResult ?? {
        response: c.json(
            { error: { message: "All endpoints failed", type: "server_error", code: "all_endpoints_failed" } },
            502,
        ),
        shouldFallback: true,
        errorCode: "all_endpoints_failed",
        errorSummary: trackingState.errorSummary || "All endpoints failed",
    };
};

export const executeWithFallbackChannels = async (
    c: Context<HonoCustomType>,
    channels: ResolvedChannelCandidate[],
    initialChannel: ResolvedChannelCandidate,
    requestBody: any,
    saveUsage: (usage: Usage) => Promise<void>,
    logFailure: (errorCode: string, errorSummary?: string) => void,
    trackingState: RequestTrackingState,
    setActiveChannel: (channel: ResolvedChannelCandidate) => void,
): Promise<Response> => {
    const attemptedChannelKeys = new Set<string>();
    let currentChannel = initialChannel;
    let fallbackCount = 0;

    while (true) {
        attemptedChannelKeys.add(currentChannel.key);
        setActiveChannel(currentChannel);
        trackingState.errorSummary = undefined;

        const provider = getProvider(currentChannel.config.type || "");
        if (!provider) {
            const errorSummary = "Channel type not supported";
            const response = c.text(errorSummary, 400);
            const nextChannel = fallbackCount < MAX_CHANNEL_FALLBACKS
                ? pickNextFallbackChannel(channels, attemptedChannelKeys)
                : null;

            trackingState.upstreamStatus = 0;
            trackingState.errorSummary = errorSummary;

            if (!nextChannel) {
                logFailure("channel_type_invalid", errorSummary);
                return response;
            }

            console.warn(
                `Fallback to channel "${nextChannel.key}" after unsupported provider `
                + `on channel "${currentChannel.key}"`
            );

            fallbackCount += 1;
            trackingState.retryCount += 1;
            currentChannel = nextChannel;
            continue;
        }

        const execution = await executeChannelWithRetries(
            c,
            currentChannel,
            requestBody,
            saveUsage,
            trackingState,
            provider,
        );

        if (execution.response.ok) {
            return execution.response;
        }

        const nextChannel = execution.shouldFallback && fallbackCount < MAX_CHANNEL_FALLBACKS
            ? pickNextFallbackChannel(channels, attemptedChannelKeys)
            : null;

        if (!nextChannel) {
            logFailure(execution.errorCode, execution.errorSummary);
            return execution.response;
        }

        await discardResponse(execution.response);

        console.warn(
            `Fallback to channel "${nextChannel.key}" after channel "${currentChannel.key}" `
            + `failed for model "${currentChannel.mapping.name}"`
        );

        fallbackCount += 1;
        trackingState.retryCount += 1;
        currentChannel = nextChannel;
    }
};
