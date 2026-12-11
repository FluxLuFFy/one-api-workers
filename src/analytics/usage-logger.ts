import { Context } from "hono";
import { BILLING_RAW_SCALE } from "../billing";

export const DEFAULT_USAGE_ANALYTICS_DATASET_NAME = "usage_events_by_token";

/**
 * D1 request log (2026-12-12): Analytics Engine is not enabled on this
 * account (no paid plan), so usage events are persisted in D1 and the
 * dashboard aggregates from here. Additive schema only.
 */
export const REQUEST_LOGS_SCHEMA = `
CREATE TABLE IF NOT EXISTS request_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ts INTEGER NOT NULL,
    route_id TEXT NOT NULL DEFAULT '',
    token_hash TEXT NOT NULL DEFAULT '',
    token_name TEXT NOT NULL DEFAULT '',
    channel_key TEXT NOT NULL DEFAULT '',
    provider_type TEXT NOT NULL DEFAULT '',
    requested_model TEXT NOT NULL DEFAULT '',
    upstream_model TEXT NOT NULL DEFAULT '',
    result TEXT NOT NULL DEFAULT '',
    stream_mode TEXT NOT NULL DEFAULT '',
    error_code TEXT NOT NULL DEFAULT '',
    status_family TEXT NOT NULL DEFAULT '',
    request_id TEXT NOT NULL DEFAULT '',
    trace_id TEXT NOT NULL DEFAULT '',
    client_ip TEXT NOT NULL DEFAULT '',
    user_agent TEXT NOT NULL DEFAULT '',
    country TEXT NOT NULL DEFAULT '',
    region TEXT NOT NULL DEFAULT '',
    city TEXT NOT NULL DEFAULT '',
    colo TEXT NOT NULL DEFAULT '',
    timezone TEXT NOT NULL DEFAULT '',
    error_summary TEXT NOT NULL DEFAULT '',
    prompt_tokens INTEGER NOT NULL DEFAULT 0,
    completion_tokens INTEGER NOT NULL DEFAULT 0,
    cached_tokens INTEGER NOT NULL DEFAULT 0,
    total_tokens INTEGER NOT NULL DEFAULT 0,
    total_cost INTEGER NOT NULL DEFAULT 0,
    cache_cost INTEGER NOT NULL DEFAULT 0,
    cache_creation_tokens INTEGER NOT NULL DEFAULT 0,
    input_cost INTEGER NOT NULL DEFAULT 0,
    output_cost INTEGER NOT NULL DEFAULT 0,
    cache_creation_cost INTEGER NOT NULL DEFAULT 0,
    cache_savings INTEGER NOT NULL DEFAULT 0,
    pricing_source TEXT NOT NULL DEFAULT 'none',
    cache_hit INTEGER NOT NULL DEFAULT 0,
    latency_ms INTEGER NOT NULL DEFAULT 0,
    retry_count INTEGER NOT NULL DEFAULT 0,
    upstream_status INTEGER NOT NULL DEFAULT 0,
    success INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_request_logs_ts ON request_logs (ts);
CREATE INDEX IF NOT EXISTS idx_request_logs_token_ts ON request_logs (token_name, ts);
CREATE INDEX IF NOT EXISTS idx_request_logs_model_ts ON request_logs (requested_model, ts);
`;

let requestLogsReadyPromise: Promise<void> | null = null;

export const ensureRequestLogsTable = async (c: Context<HonoCustomType>): Promise<void> => {
    if (!requestLogsReadyPromise) {
        requestLogsReadyPromise = (async () => {
            const statements = REQUEST_LOGS_SCHEMA.split(";").map((q) => q.trim()).filter(Boolean);
            for (const statement of statements) {
                await c.env.DB.prepare(statement).run();
            }
            // Additive migrations for pre-existing tables.
            for (const col of [
                "cache_creation_tokens INTEGER NOT NULL DEFAULT 0",
                "input_cost INTEGER NOT NULL DEFAULT 0",
                "output_cost INTEGER NOT NULL DEFAULT 0",
                "cache_creation_cost INTEGER NOT NULL DEFAULT 0",
                "cache_savings INTEGER NOT NULL DEFAULT 0",
                "pricing_source TEXT NOT NULL DEFAULT 'none'",
                "cache_hit INTEGER NOT NULL DEFAULT 0",
            ]) {
                try { await c.env.DB.prepare(`ALTER TABLE request_logs ADD COLUMN ${col}`).run(); }
                catch { /* column already exists */ }
            }
        })().catch((error) => {
            requestLogsReadyPromise = null;
            throw error;
        });
    }
    await requestLogsReadyPromise;
};

const RETENTION_MS = 90 * 24 * 60 * 60 * 1000;

const insertRequestLog = async (
    c: Context<HonoCustomType>,
    context: UsageLogContext,
    usage: Usage,
    costResult: UsageCostResult,
    result: "success" | "failure",
    errorCode: string,
    errorSummary: string
): Promise<void> => {
    await ensureRequestLogsTable(c);
    const promptTokens = Math.max(0, Math.round(safeNumber(usage.prompt_tokens)));
    const completionTokens = Math.max(0, Math.round(safeNumber(usage.completion_tokens)));
    const cachedTokens = Math.max(0, Math.round(safeNumber(usage.cached_tokens)));
    const totalTokens = Math.max(
        0,
        Math.round(safeNumber(usage.total_tokens ?? (promptTokens + completionTokens + cachedTokens)))
    );
    const upstreamStatus = Math.round(safeNumber(context.trackingState.upstreamStatus));
    await c.env.DB.prepare(
        `INSERT INTO request_logs (
            ts, route_id, token_hash, token_name, channel_key, provider_type,
            requested_model, upstream_model, result, stream_mode, error_code,
            status_family, request_id, trace_id, client_ip, user_agent, country,
            region, city, colo, timezone, error_summary, prompt_tokens,
            completion_tokens, cached_tokens, total_tokens, total_cost, cache_cost,
            latency_ms, retry_count, upstream_status, success,
            cache_creation_tokens, input_cost, output_cost, cache_creation_cost,
            cache_savings, pricing_source, cache_hit
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).bind(
        Date.now(),
        normalizeDimension(context.routeId),
        normalizeDimension(context.tokenHash),
        normalizeDimension(context.tokenName),
        normalizeDimension(context.channelKey),
        normalizeDimension(context.providerType),
        normalizeDimension(context.requestedModel),
        normalizeDimension(context.upstreamModel),
        result,
        context.streamMode,
        normalizeDimension(errorCode),
        getStatusFamily(upstreamStatus),
        normalizeDimension(context.requestId),
        normalizeDimension(context.traceId),
        normalizeDimension(context.clientIp),
        normalizeDimension(context.userAgent),
        normalizeDimension(context.country),
        normalizeDimension(context.region),
        normalizeDimension(context.city),
        normalizeDimension(context.colo),
        normalizeDimension(context.timezone),
        normalizeDimension(errorSummary),
        promptTokens,
        completionTokens,
        cachedTokens,
        totalTokens,
        Math.max(0, Math.round(safeNumber(costResult.totalCost))),
        Math.max(0, Math.round(safeNumber(costResult.cacheCost))),
        Math.max(0, Date.now() - context.startedAt),
        Math.max(0, Math.round(safeNumber(context.trackingState.retryCount))),
        upstreamStatus,
        result === "success" ? 1 : 0,
        Math.max(0, Math.round(safeNumber(usage.cache_creation_tokens))),
        Math.max(0, Math.round(safeNumber(costResult.inputCost))),
        Math.max(0, Math.round(safeNumber(costResult.outputCost))),
        Math.max(0, Math.round(safeNumber(costResult.cacheCreationCost))),
        Math.max(0, Math.round(safeNumber(costResult.cacheSavings))),
        normalizeDimension(costResult.pricingSource || "none"),
        costResult.cacheHit ? 1 : 0
    ).run();

    // Opportunistic retention prune (~1% of writes): keep 90 days.
    if (Math.random() < 0.01) {
        await c.env.DB.prepare(`DELETE FROM request_logs WHERE ts < ?`)
            .bind(Date.now() - RETENTION_MS)
            .run();
    }
};

const scheduleRequestLog = (
    c: Context<HonoCustomType>,
    context: UsageLogContext,
    usage: Usage,
    costResult: UsageCostResult,
    result: "success" | "failure",
    errorCode: string,
    errorSummary: string
) => {
    const promise = insertRequestLog(c, context, usage, costResult, result, errorCode, errorSummary)
        .catch((error) => console.error("Failed to write D1 request log:", error));
    try {
        c.executionCtx.waitUntil(promise);
    } catch {
        // No execution context (tests): the promise still runs.
        void promise;
    }
};


export type UsageLogContext = {
    routeId: string;
    tokenHash: string;
    tokenName: string;
    channelKey: string;
    providerType: string;
    requestedModel: string;
    upstreamModel: string;
    streamMode: "stream" | "sync";
    requestId: string;
    traceId: string;
    clientIp: string;
    userAgent: string;
    country: string;
    region: string;
    city: string;
    colo: string;
    timezone: string;
    startedAt: number;
    trackingState: RequestTrackingState;
}

export type UsageCostResult = {
    totalCost: number;
    cacheCost: number;
    inputCost?: number;
    outputCost?: number;
    cacheCreationCost?: number;
    cacheSavings?: number;
    pricingSource?: string;
    cacheHit?: boolean;
}

type FailureLogParams = {
    errorCode: string;
    errorSummary?: string;
}

const MAX_DIMENSION_LENGTH = 200;

const safeNumber = (value: unknown): number => {
    return typeof value === "number" && Number.isFinite(value) ? value : 0;
};

const normalizeDimension = (value: unknown): string => {
    if (typeof value !== "string") {
        return "";
    }

    return value.slice(0, MAX_DIMENSION_LENGTH);
};

const firstNonEmpty = (...values: Array<string | null | undefined>): string => {
    for (const value of values) {
        if (typeof value === "string" && value.trim().length > 0) {
            return value.trim();
        }
    }

    return "";
};

const getStatusFamily = (status?: number): string => {
    if (!status || status < 100) {
        return "network";
    }

    return `${Math.floor(status / 100)}xx`;
};

const getDatasetName = (c: Context<HonoCustomType>): string => {
    return c.env.USAGE_ANALYTICS_DATASET || DEFAULT_USAGE_ANALYTICS_DATASET_NAME;
};

const getAnalyticsBinding = (c: Context<HonoCustomType>): AnalyticsEngineDataset | null => {
    if (!c.env.USAGE_ANALYTICS || !getDatasetName(c)) {
        return null;
    }

    return c.env.USAGE_ANALYTICS;
};

const writeDataPoint = (
    c: Context<HonoCustomType>,
    point: AnalyticsEngineDataPoint
) => {
    const binding = getAnalyticsBinding(c);
    if (!binding) {
        return;
    }

    try {
        binding.writeDataPoint(point);
    } catch (error) {
        console.error("Failed to write usage analytics datapoint:", error);
    }
};

const extractSummaryFromUnknown = (value: unknown): string => {
    if (typeof value === "string") {
        return normalizeDimension(value.replace(/\s+/g, " ").trim());
    }

    if (value && typeof value === "object") {
        const candidateRecord = value as Record<string, unknown>;
        for (const key of ["message", "error", "detail", "description", "reason", "title"]) {
            const candidateValue = candidateRecord[key];
            if (typeof candidateValue === "string" && candidateValue.trim()) {
                return normalizeDimension(candidateValue.replace(/\s+/g, " ").trim());
            }
            if (candidateValue && typeof candidateValue === "object") {
                const nested = extractSummaryFromUnknown(candidateValue);
                if (nested) {
                    return nested;
                }
            }
        }
    }

    return "";
};

export const summarizeErrorText = (text: string): string => {
    const normalized = text.replace(/\s+/g, " ").trim();
    if (!normalized) {
        return "";
    }

    try {
        const parsed = JSON.parse(normalized) as unknown;
        const summary = extractSummaryFromUnknown(parsed);
        if (summary) {
            return summary;
        }
    } catch {
        // ignore JSON parse errors and fallback to plain text
    }

    return normalizeDimension(normalized);
};

export const summarizeErrorFromResponse = async (response: Response): Promise<string> => {
    try {
        const text = await response.clone().text();
        return summarizeErrorText(text);
    } catch {
        return "";
    }
};

export const summarizeErrorFromUnknown = (error: unknown): string => {
    if (error instanceof Error) {
        return summarizeErrorText(error.message);
    }

    return summarizeErrorText(String(error ?? ""));
};

export const buildUsageRequestMetadata = (c: Context<HonoCustomType>) => {
    const requestCf = (c.req.raw.cf || {}) as Partial<IncomingRequestCfProperties<unknown>>;
    const requestId = firstNonEmpty(
        c.req.header("x-request-id"),
        c.req.header("cf-ray"),
        crypto.randomUUID()
    );
    const traceId = firstNonEmpty(
        c.req.header("traceparent"),
        c.req.header("x-b3-traceid"),
        c.req.header("x-trace-id"),
        requestId
    );

    return {
        requestId,
        traceId,
        clientIp: firstNonEmpty(
            c.req.header("cf-connecting-ip"),
            c.req.header("x-real-ip"),
            c.req.header("x-forwarded-for")?.split(",")[0]
        ),
        userAgent: firstNonEmpty(c.req.header("user-agent")),
        country: firstNonEmpty(requestCf.country),
        region: firstNonEmpty(requestCf.region, requestCf.regionCode),
        city: firstNonEmpty(requestCf.city),
        colo: firstNonEmpty(requestCf.colo),
        timezone: firstNonEmpty(requestCf.timezone),
    };
};

const buildCommonPoint = (
    context: UsageLogContext,
    usage: Usage,
    costResult: UsageCostResult,
    result: "success" | "failure",
    errorCode: string,
    errorSummary: string
): AnalyticsEngineDataPoint => {
    const promptTokens = safeNumber(usage.prompt_tokens);
    const completionTokens = safeNumber(usage.completion_tokens);
    const cachedTokens = safeNumber(usage.cached_tokens);
    const totalTokens = safeNumber(
        usage.total_tokens ?? (promptTokens + completionTokens + cachedTokens)
    );
    const upstreamStatus = safeNumber(context.trackingState.upstreamStatus);

    return {
        indexes: [context.tokenHash],
        blobs: [
            normalizeDimension(context.routeId),
            normalizeDimension(context.tokenName),
            normalizeDimension(context.channelKey),
            normalizeDimension(context.providerType),
            normalizeDimension(context.requestedModel),
            normalizeDimension(context.upstreamModel),
            result,
            context.streamMode,
            normalizeDimension(errorCode),
            getStatusFamily(upstreamStatus),
            normalizeDimension(context.requestId),
            normalizeDimension(context.traceId),
            normalizeDimension(context.clientIp),
            normalizeDimension(context.userAgent),
            normalizeDimension(context.country),
            normalizeDimension(context.region),
            normalizeDimension(context.city),
            normalizeDimension(context.colo),
            normalizeDimension(context.timezone),
            normalizeDimension(errorSummary),
        ],
        doubles: [
            promptTokens,
            completionTokens,
            cachedTokens,
            totalTokens,
            safeNumber(costResult.totalCost),
            Math.max(0, Date.now() - context.startedAt),
            safeNumber(context.trackingState.retryCount),
            upstreamStatus,
            result === "success" ? 1 : 0,
            BILLING_RAW_SCALE,
            safeNumber(costResult.cacheCost),
        ],
    };
};

export const writeUsageSuccessEvent = (
    c: Context<HonoCustomType>,
    context: UsageLogContext,
    usage: Usage,
    costResult: UsageCostResult
) => {
    writeDataPoint(c, buildCommonPoint(context, usage, costResult, "success", "", ""));
    scheduleRequestLog(c, context, usage, costResult, "success", "", "");
};

export const writeUsageFailureEvent = (
    c: Context<HonoCustomType>,
    context: UsageLogContext,
    params: FailureLogParams
) => {
    writeDataPoint(
        c,
        buildCommonPoint(
            context,
            {},
            {
                totalCost: 0,
                cacheCost: 0,
            },
            "failure",
            params.errorCode,
            params.errorSummary || context.trackingState.errorSummary || ""
        )
    );
    scheduleRequestLog(
        c,
        context,
        {},
        { totalCost: 0, cacheCost: 0 },
        "failure",
        params.errorCode,
        params.errorSummary || context.trackingState.errorSummary || ""
    );
};

export const hashTokenKey = async (value: string): Promise<string> => {
    const bytes = new TextEncoder().encode(value);
    const digest = await crypto.subtle.digest("SHA-256", bytes);
    return Array.from(new Uint8Array(digest))
        .map((part) => part.toString(16).padStart(2, "0"))
        .join("")
        .slice(0, 32);
};
