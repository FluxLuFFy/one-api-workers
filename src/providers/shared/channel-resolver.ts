import { Context } from "hono"
import { getApiKeyFromHeaders, fetchTokenData, fetchChannelsForToken } from "./auth"
import { RouteId, getRoutePolicy } from "./route-policy"
import { findChannelModelMapping, getJsonSetting } from "../../utils"
import { CONSTANTS } from "../../constants"
import { TokenUtils } from "../../admin/token_utils"
import { normalizeChannelConfig } from "../../channel-config"
import { checkBudgets, checkRateLimits, maybeSendBudgetAlerts } from "../../ratelimit"
import { getFeatures, scrubBodyPii } from "../../features"
import { estimateTokensFromText } from "./usage-utils"
import {
    buildUsageRequestMetadata,
    hashTokenKey,
    writeUsageFailureEvent,
    writeUsageSuccessEvent,
} from "../../analytics/usage-logger"


const jsonError = (c: any, message: string, status: number, code: string) =>
    c.json({ error: { message, type: status === 401 ? "invalid_request_error" : status >= 500 ? "server_error" : "invalid_request_error", code } }, status);

export type ResolvedChannelCandidate = {
    key: string
    config: ChannelConfig
    mapping: ChannelModelMapping
}

export type ChannelResolution = {
    channels: ResolvedChannelCandidate[]
    initialChannel: ResolvedChannelCandidate
    requestBody: any
    saveUsage: (usage: Usage) => Promise<void>
    logFailure: (errorCode: string, errorSummary?: string) => void
    trackingState: RequestTrackingState
    setActiveChannel: (channel: ResolvedChannelCandidate) => void
    cacheEnabled: boolean
    cacheTtlSeconds: number
    tokenHash: string
    logCacheHit: () => void
}

export const pickHighestPriorityChannel = (
    channels: ResolvedChannelCandidate[]
): ResolvedChannelCandidate => {
    const maxWeight = channels.reduce((highest, current) => {
        return Math.max(highest, current.config.weight ?? 0);
    }, 0);
    const highestPriorityChannels = channels.filter((channel) => {
        return (channel.config.weight ?? 0) === maxWeight;
    });
    // Weighted share within the top priority tier (traffic_weight, default 1).
    const weights = highestPriorityChannels.map((ch) =>
        Math.max(0, Number(ch.config.traffic_weight) || 0) || 1);
    const total = weights.reduce((a, b) => a + b, 0);
    let roll = Math.random() * total;
    for (let i = 0; i < highestPriorityChannels.length; i++) {
        roll -= weights[i];
        if (roll <= 0) return highestPriorityChannels[i];
    }
    return highestPriorityChannels[highestPriorityChannels.length - 1];
}

export const resolveChannel = async (
    c: Context<HonoCustomType>,
    routeId: RouteId
): Promise<ChannelResolution | Response> => {
    const requestStartedAt = Date.now();
    const requestMetadata = buildUsageRequestMetadata(c);
    // Failures before a channel is resolved (bad model, quota, auth, ...)
    // must still land in request_logs or the dashboard undercounts failures.
    const logEarlyFailure = async (params: {
        apiKey?: string;
        tokenName?: string;
        requestedModel?: string;
        errorCode: string;
        errorSummary: string;
        status: number;
    }) => {
        try {
            writeUsageFailureEvent(c, {
                routeId,
                tokenHash: params.apiKey ? await hashTokenKey(params.apiKey) : "",
                tokenName: params.tokenName || "",
                channelKey: "",
                providerType: "",
                requestedModel: params.requestedModel || "",
                upstreamModel: "",
                streamMode: "sync",
                requestId: requestMetadata.requestId,
                traceId: requestMetadata.traceId,
                clientIp: requestMetadata.clientIp,
                userAgent: requestMetadata.userAgent,
                country: requestMetadata.country,
                region: requestMetadata.region,
                city: requestMetadata.city,
                colo: requestMetadata.colo,
                timezone: requestMetadata.timezone,
                startedAt: requestStartedAt,
                trackingState: { retryCount: 0, upstreamStatus: params.status },
            }, { errorCode: params.errorCode, errorSummary: params.errorSummary });
        } catch (error) {
            console.error("Failed to log early request failure:", error);
        }
    };

    const apiKey = getApiKeyFromHeaders(c);
    if (!apiKey) {
        await logEarlyFailure({ errorCode: "missing_api_key", errorSummary: "Authorization header or x-api-key not found", status: 401 });
        return jsonError(c, "Authorization header or x-api-key not found", 401, "missing_api_key");
    }

    const tokenInfo = await fetchTokenData(c, apiKey);
    if (!tokenInfo) {
        await logEarlyFailure({ apiKey, tokenName: "(invalid key)", errorCode: "invalid_api_key", errorSummary: "Invalid API key", status: 401 });
        return jsonError(c, "Invalid API key", 401, "invalid_api_key");
    }

    const { tokenData, usage } = tokenInfo;
    const earlyTokenName = tokenData.name?.trim() || "未命名令牌";

    const channelsResult = await fetchChannelsForToken(c, tokenData);

    if (!channelsResult.results || channelsResult.results.length === 0) {
        await logEarlyFailure({ apiKey, tokenName: earlyTokenName, errorCode: "no_channels", errorSummary: "No available channels for this token", status: 401 });
        return jsonError(c, "No available channels for this token", 401, "no_channels");
    }

    let requestBody: any;
    try {
        requestBody = await c.req.json();
    } catch (error) {
        await logEarlyFailure({ apiKey, tokenName: earlyTokenName, errorCode: "invalid_json", errorSummary: "Invalid JSON body", status: 400 });
        return jsonError(c, "Invalid JSON body", 400, "invalid_json");
    }
    const requestedModel = requestBody && typeof requestBody === "object" && !Array.isArray(requestBody)
        ? requestBody.model
        : undefined;
    if (!requestedModel || typeof requestedModel !== "string") {
        await logEarlyFailure({ apiKey, tokenName: earlyTokenName, errorCode: "model_required", errorSummary: "Model is required", status: 400 });
        return jsonError(c, "Model is required", 400, "model_required");
    }

    // Rate limits + budget caps (per token), OpenAI-style 429/402.
    {
        const tokenHashEarly = await hashTokenKey(apiKey);
        const estPrompt = estimateTokensFromText(JSON.stringify(requestBody.messages || requestBody.input || ""));
        const rate = await checkRateLimits(c, tokenHashEarly, requestedModel, tokenData, estPrompt);
        const budget = rate.ok ? await checkBudgets(c, tokenHashEarly, tokenData) : rate;
        if (!budget.ok) {
            await logEarlyFailure({ apiKey, tokenName: earlyTokenName, requestedModel, errorCode: budget.code, errorSummary: budget.message, status: budget.status });
            return c.json({ error: { message: budget.message, type: budget.status === 429 ? "rate_limit_error" : "insufficient_quota", code: budget.code } },
                budget.status as 429,
                budget.retryAfter ? { "Retry-After": String(budget.retryAfter) } : undefined);
        }
    }

    // Guardrails-lite + token model restrictions.
    const features = await getFeatures(c);
    {
        const modelLower = requestedModel.toLowerCase();
        const blocked = [...(tokenData.blocked_models || []), ...features.guardrails.blockedModels]
            .some((m) => m.toLowerCase() === modelLower);
        const notAllowed = tokenData.allowed_models?.length
            && !tokenData.allowed_models.some((m) => m.toLowerCase() === modelLower);
        const bodyText = JSON.stringify(requestBody.messages || requestBody.input || "").toLowerCase();
        const keyword = features.guardrails.blockedKeywords.find((k) => bodyText.includes(k.toLowerCase()));
        if (blocked || notAllowed || keyword) {
            const message = keyword ? `Blocked by guardrail keyword` : `Model ${requestedModel} is blocked for this token`;
            await logEarlyFailure({ apiKey, tokenName: earlyTokenName, requestedModel, errorCode: "guardrail_blocked", errorSummary: message, status: 400 });
            return c.json({ error: { message, type: "invalid_request_error", code: "guardrail_blocked" } }, 400);
        }
        const cap = Math.min(
            tokenData.max_output_tokens || Infinity,
            features.guardrails.maxOutputTokens || Infinity
        );
        if (Number.isFinite(cap)) {
            if (typeof requestBody.max_tokens === "number") requestBody.max_tokens = Math.min(requestBody.max_tokens, cap);
            else if (routeId === "chat-completions" || routeId === "messages") requestBody.max_tokens = cap;
            if (typeof requestBody.max_output_tokens === "number") requestBody.max_output_tokens = Math.min(requestBody.max_output_tokens, cap);
            else if (routeId === "responses") requestBody.max_output_tokens = cap;
        }
        if (features.guardrails.scrubPii) {
            if (requestBody.messages) requestBody.messages = scrubBodyPii(requestBody.messages);
            if (requestBody.input) requestBody.input = scrubBodyPii(requestBody.input);
        }
    }

    const policy = getRoutePolicy(routeId);
    const allowedTypes = policy.allowedTypes;

    let availableChannels: ResolvedChannelCandidate[] = [];
    let hasDisabledMatchingChannel = false;
    const wrongTypeMatchingTypes = new Set<string>();

    for (const row of channelsResult.results) {
        const config = (() => {
            try {
                return normalizeChannelConfig(JSON.parse(row.value) as ChannelConfig);
            } catch {
                return null;
            }
        })();
        if (!config) {
            console.error(`Invalid channel config for key: ${row.key}`);
            continue;
        }

        const mapping = findChannelModelMapping(config, requestedModel);
        if (!mapping) {
            continue;
        }

        if (allowedTypes && (!config.type || !allowedTypes.includes(config.type))) {
            if (config.enabled) {
                wrongTypeMatchingTypes.add(config.type || "unknown");
            }
            continue;
        }

        if (!config.enabled) {
            hasDisabledMatchingChannel = true;
            continue;
        }

        availableChannels.push({
            key: row.key,
            config: config,
            mapping,
        });
    }

    if (availableChannels.length === 0) {
        if (hasDisabledMatchingChannel) {
            await logEarlyFailure({ apiKey, tokenName: earlyTokenName, requestedModel, errorCode: "channel_disabled", errorSummary: `No enabled channels available for model: ${requestedModel}`, status: 503 });
            return jsonError(c, `No enabled channels available for model: ${requestedModel}. Please enable a channel first.`, 503, "channel_disabled");
        }
        if (wrongTypeMatchingTypes.size > 0) {
            const types = [...wrongTypeMatchingTypes].join(", ");
            await logEarlyFailure({ apiKey, tokenName: earlyTokenName, requestedModel, errorCode: "channel_type_mismatch", errorSummary: `Model ${requestedModel} is configured only on channel type(s) ${types}, which cannot serve this route (${routeId})`, status: 400 });
            return jsonError(c, `Model ${requestedModel} is configured only on channel type(s) ${types}, which cannot serve this route (${routeId}). Use a channel type supported by this route, or call the route that matches the channel type.`, 400, "channel_type_mismatch");
        }
        await logEarlyFailure({ apiKey, tokenName: earlyTokenName, requestedModel, errorCode: "model_not_supported", errorSummary: `Model not supported: ${requestedModel}. Please configure models.`, status: 400 });
        return jsonError(c, `Model not supported: ${requestedModel}. Please configure models.`, 400, "model_not_supported");
    }

    const requestedChannelKey = c.req.raw.headers.get('x-channel-key')?.trim();
    if (requestedChannelKey) {
        const hasTokenAccessToChannel = channelsResult.results.some((row) => row.key === requestedChannelKey);
        if (!hasTokenAccessToChannel) {
            await logEarlyFailure({ apiKey, tokenName: earlyTokenName, requestedModel, errorCode: "channel_forbidden", errorSummary: `Token is not allowed to use channel: ${requestedChannelKey}`, status: 403 });
            return jsonError(c, `Token is not allowed to use channel: ${requestedChannelKey}`, 403, "channel_forbidden");
        }

        const selectedChannel = availableChannels.find((channel) => channel.key === requestedChannelKey);
        if (!selectedChannel) {
            await logEarlyFailure({ apiKey, tokenName: earlyTokenName, requestedModel, errorCode: "channel_unsupported", errorSummary: `Channel does not support this route or model: ${requestedChannelKey}`, status: 400 });
            return jsonError(c, `Channel does not support this route or model: ${requestedChannelKey}`, 400, "channel_unsupported");
        }

        availableChannels = [selectedChannel];
    }

    if (!TokenUtils.hasRemainingQuota(tokenData.total_quota, usage)) {
        // 一次性读取全局定价，避免对每个渠道重复查询
        const globalPricing = await getJsonSetting<Record<string, ModelPricing>>(c, CONSTANTS.MODEL_PRICING_KEY);
        const freeChannels = await Promise.all(
            availableChannels.map(async (channel) => ({
                channel,
                requiresPaidQuota: await TokenUtils.modelRequiresPaidQuota(c, requestedModel, channel.config, globalPricing),
            }))
        );

        availableChannels = freeChannels
            .filter((item) => !item.requiresPaidQuota)
            .map((item) => item.channel);

        if (availableChannels.length === 0) {
            await logEarlyFailure({ apiKey, tokenName: earlyTokenName, requestedModel, errorCode: "quota_exceeded", errorSummary: "Quota exceeded for paid models", status: 402 });
            return jsonError(c, "Quota exceeded for paid models", 402, "quota_exceeded");
        }
    }

    const selectedChannel = pickHighestPriorityChannel(availableChannels);
    const trackingState: RequestTrackingState = {
        retryCount: 0,
    };
    const tokenHash = await hashTokenKey(apiKey);
    const tokenName = earlyTokenName;
    const usageContext = {
        routeId,
        tokenHash,
        tokenName,
        channelKey: selectedChannel.key,
        providerType: selectedChannel.config.type || "unknown",
        requestedModel,
        upstreamModel: selectedChannel.mapping.id,
        streamMode: requestBody.stream === true ? "stream" as const : "sync" as const,
        requestId: requestMetadata.requestId,
        traceId: requestMetadata.traceId,
        clientIp: requestMetadata.clientIp,
        userAgent: requestMetadata.userAgent,
        country: requestMetadata.country,
        region: requestMetadata.region,
        city: requestMetadata.city,
        colo: requestMetadata.colo,
        timezone: requestMetadata.timezone,
        startedAt: requestStartedAt,
        trackingState,
    };
    let usageLogState: "idle" | "processing" | "done" = "idle";
    let activeChannel = selectedChannel;

    const setActiveChannel = (channel: ResolvedChannelCandidate) => {
        activeChannel = channel;
        usageContext.channelKey = channel.key;
        usageContext.providerType = channel.config.type || "unknown";
        usageContext.upstreamModel = channel.mapping.id;
    };

    const saveUsage = async (usage: Usage) => {
        if (usageLogState !== "idle") {
            return;
        }

        usageLogState = "processing";
        try {
            const costResult = await TokenUtils.processUsage(
                c,
                apiKey,
                requestedModel,
                activeChannel.key,
                activeChannel.config,
                usage,
                activeChannel.mapping.id
            );

            if (costResult.quotaExceeded) {
                writeUsageFailureEvent(c, usageContext, {
                    errorCode: "quota_exceeded",
                    errorSummary: `Usage charge rejected: token quota exceeded (cost: ${costResult.totalCost})`,
                });
            } else {
                writeUsageSuccessEvent(c, usageContext, usage, costResult);
            }
            usageLogState = "done";
            try {
                c.executionCtx.waitUntil(
                    maybeSendBudgetAlerts(c, tokenHash, tokenName, tokenData).catch(() => {})
                );
            } catch { /* tests */ }
        } catch (error) {
            // Do not reset to idle: a retry would double-charge / double-log.
            // The upstream request succeeded, so record it (zero cost) once.
            usageLogState = "done";
            console.error('Error processing usage:', error);
            writeUsageSuccessEvent(c, usageContext, usage, { totalCost: 0, cacheCost: 0 });
        }
    };

    const logFailure = (errorCode: string, errorSummary?: string) => {
        if (usageLogState !== "idle") {
            return;
        }
        usageLogState = "done";
        writeUsageFailureEvent(c, usageContext, { errorCode, errorSummary });
    };

    const logCacheHit = () => {
        if (usageLogState !== "idle") return;
        usageLogState = "done";
        writeUsageSuccessEvent(c, usageContext,
            { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 },
            { totalCost: 0, cacheCost: 0, pricingSource: "none", cacheHit: true });
    };
    return {
        channels: availableChannels,
        initialChannel: selectedChannel,
        requestBody,
        saveUsage,
        logFailure,
        trackingState,
        setActiveChannel,
        cacheEnabled: Boolean(tokenData.cache_enabled || features.cache.enabled),
        cacheTtlSeconds: features.cache.ttlSeconds,
        tokenHash,
        logCacheHit,
    };
}
