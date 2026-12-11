import { Context } from "hono";

import { ensureRequestLogsTable } from "./usage-logger";
import { t } from "../i18n";

/**
 * Dashboard analytics backed by the D1 `request_logs` table.
 *
 * Previously these queries hit Cloudflare Analytics Engine, which is not
 * enabled on this account (no paid plan): writes were no-ops (no binding)
 * and queries were disabled, so every dashboard number was permanently 0.
 * Response shapes are unchanged so the existing UI works as-is; `sampled`
 * is now false because D1 rows are exact, not sampled.
 */

export type AnalyticsRange = "24h" | "7d" | "30d" | "90d";
export type AnalyticsBreakdownDimension = "token" | "channel" | "model" | "provider";
export type UsageLogFilterDimension =
    | "route"
    | "token"
    | "channel"
    | "model"
    | "provider"
    | "requestId"
    | "traceId"
    | "clientIp"
    | "userAgent"
    | "country"
    | "region"
    | "city"
    | "colo"
    | "timezone"
    | "result"
    | "errorCode"
    | "errorSummary";

type UsageLogQueryParams = {
    start?: string;
    end?: string;
    dimension?: string;
    keyword?: string;
    result?: string;
    page?: string;
};

export class AnalyticsQueryValidationError extends Error {}

export class AnalyticsQueryUpstreamError extends Error {
    readonly statusCode: number;

    constructor(message: string, statusCode = 502) {
        super(message);
        this.name = "AnalyticsQueryUpstreamError";
        this.statusCode = statusCode;
    }
}

export class AnalyticsQueryTimeoutError extends AnalyticsQueryUpstreamError {
    constructor(timeoutMs: number) {
        super(`Analytics query timed out after ${timeoutMs}ms`, 504);
        this.name = "AnalyticsQueryTimeoutError";
    }
}

const USAGE_LOG_PAGE_SIZE = 50;
const DAY_MS = 24 * 60 * 60 * 1000;

const RANGE_MS: Record<AnalyticsRange, number> = {
    "24h": DAY_MS,
    "7d": 7 * DAY_MS,
    "30d": 30 * DAY_MS,
    "90d": 90 * DAY_MS,
};

const BREAKDOWN_COLUMNS: Record<AnalyticsBreakdownDimension, string> = {
    token: "token_name",
    channel: "channel_key",
    model: "requested_model",
    provider: "provider_type",
};

const LOG_FILTER_COLUMNS: Record<UsageLogFilterDimension, string> = {
    route: "route_id",
    token: "token_name",
    channel: "channel_key",
    model: "requested_model",
    provider: "provider_type",
    requestId: "request_id",
    traceId: "trace_id",
    clientIp: "client_ip",
    userAgent: "user_agent",
    country: "country",
    region: "region",
    city: "city",
    colo: "colo",
    timezone: "timezone",
    result: "result",
    errorCode: "error_code",
    errorSummary: "error_summary",
};

const toNumber = (value: unknown): number => {
    if (typeof value === "number" && Number.isFinite(value)) {
        return value;
    }
    if (typeof value === "string" && value.length > 0) {
        const parsed = Number(value);
        if (Number.isFinite(parsed)) {
            return parsed;
        }
    }
    return 0;
};

const toText = (value: unknown): string => {
    return typeof value === "string" ? value : "";
};

const getRange = (range?: string): AnalyticsRange => {
    return range && range in RANGE_MS ? (range as AnalyticsRange) : "24h";
};

const startOfUtcDayMs = (ms: number): number => {
    const date = new Date(ms);
    return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
};

type Totals = {
    requests: number;
    successes: number;
    failures: number;
    successRate: number;
    totalCost: number;
    totalTokens: number;
    promptTokens: number;
    completionTokens: number;
    cachedTokens: number;
    cacheCreationTokens: number;
    inputCost: number;
    outputCost: number;
    cacheCost: number;
    cacheCreationCost: number;
    cacheSavings: number;
    cacheHitRate: number;
    cacheHits: number;
    unpricedRequests: number;
    avgLatencyMs: number;
};

const TOTALS_SELECT = `
    COUNT(*) AS requests,
    COALESCE(SUM(success), 0) AS successes,
    COALESCE(SUM(total_cost), 0) AS total_cost,
    COALESCE(SUM(total_tokens), 0) AS total_tokens,
    COALESCE(SUM(prompt_tokens), 0) AS prompt_tokens,
    COALESCE(SUM(completion_tokens), 0) AS completion_tokens,
    COALESCE(SUM(cached_tokens), 0) AS cached_tokens,
    COALESCE(SUM(cache_creation_tokens), 0) AS cache_creation_tokens,
    COALESCE(SUM(input_cost), 0) AS input_cost,
    COALESCE(SUM(output_cost), 0) AS output_cost,
    COALESCE(SUM(cache_cost), 0) AS cache_cost,
    COALESCE(SUM(cache_creation_cost), 0) AS cache_creation_cost,
    COALESCE(SUM(cache_savings), 0) AS cache_savings,
    COALESCE(SUM(cache_hit), 0) AS cache_hits,
    COALESCE(SUM(CASE WHEN success=1 AND pricing_source='none' THEN 1 ELSE 0 END), 0) AS unpriced_requests,
    COALESCE(AVG(latency_ms), 0) AS avg_latency_ms
`;

const rowToTotals = (row: Record<string, unknown> | undefined): Totals => {
    const requests = toNumber(row?.requests);
    const successes = toNumber(row?.successes);
    return {
        requests,
        successes,
        failures: Math.max(0, requests - successes),
        successRate: requests > 0 ? successes / requests : 0,
        totalCost: toNumber(row?.total_cost),
        totalTokens: toNumber(row?.total_tokens),
        promptTokens: toNumber(row?.prompt_tokens),
        completionTokens: toNumber(row?.completion_tokens),
        cachedTokens: toNumber(row?.cached_tokens),
        cacheCreationTokens: toNumber(row?.cache_creation_tokens),
        inputCost: toNumber(row?.input_cost),
        outputCost: toNumber(row?.output_cost),
        cacheCost: toNumber(row?.cache_cost),
        cacheCreationCost: toNumber(row?.cache_creation_cost),
        cacheSavings: toNumber(row?.cache_savings),
        cacheHits: toNumber(row?.cache_hits),
        unpricedRequests: toNumber(row?.unpriced_requests),
        cacheHitRate: (() => { const p=toNumber(row?.prompt_tokens), ch=toNumber(row?.cached_tokens); return (p+ch)>0 ? ch/(p+ch) : 0; })(),
        avgLatencyMs: toNumber(row?.avg_latency_ms),
    };
};

const queryTotalsSince = async (
    c: Context<HonoCustomType>,
    sinceMs: number
): Promise<Totals> => {
    const row = await c.env.DB.prepare(
        `SELECT ${TOTALS_SELECT} FROM request_logs WHERE ts >= ?`
    ).bind(sinceMs).first<Record<string, unknown>>();
    return rowToTotals(row ?? undefined);
};

const EVENT_SELECT = `
    ts, route_id, token_name, channel_key, provider_type, requested_model,
    upstream_model, result, stream_mode, error_code, status_family,
    request_id, trace_id, client_ip, user_agent, country, region, city,
    colo, timezone, error_summary, prompt_tokens, completion_tokens,
    cached_tokens, total_tokens, total_cost, cache_cost, latency_ms,
    retry_count, upstream_status, cache_creation_tokens, input_cost,
    output_cost, cache_creation_cost, cache_savings, pricing_source, cache_hit
`;

const rowToEvent = (row: Record<string, unknown>) => ({
    timestamp: new Date(toNumber(row.ts)).toISOString(),
    routeId: toText(row.route_id),
    tokenName: toText(row.token_name),
    channelKey: toText(row.channel_key),
    providerType: toText(row.provider_type),
    requestedModel: toText(row.requested_model),
    upstreamModel: toText(row.upstream_model),
    result: toText(row.result),
    streamMode: toText(row.stream_mode),
    errorCode: toText(row.error_code),
    statusFamily: toText(row.status_family),
    requestId: toText(row.request_id),
    traceId: toText(row.trace_id),
    clientIp: toText(row.client_ip),
    userAgent: toText(row.user_agent),
    country: toText(row.country),
    region: toText(row.region),
    city: toText(row.city),
    colo: toText(row.colo),
    timezone: toText(row.timezone),
    errorSummary: toText(row.error_summary),
    promptTokens: toNumber(row.prompt_tokens),
    completionTokens: toNumber(row.completion_tokens),
    cachedTokens: toNumber(row.cached_tokens),
    totalTokens: toNumber(row.total_tokens),
    totalCost: toNumber(row.total_cost),
    cacheCost: toNumber(row.cache_cost),
    latencyMs: toNumber(row.latency_ms),
    retryCount: toNumber(row.retry_count),
    upstreamStatus: toNumber(row.upstream_status),
    cacheCreationTokens: toNumber(row.cache_creation_tokens),
    inputCost: toNumber(row.input_cost),
    outputCost: toNumber(row.output_cost),
    cacheCreationCost: toNumber(row.cache_creation_cost),
    cacheSavings: toNumber(row.cache_savings),
    pricingSource: toText(row.pricing_source),
    cacheHit: toNumber(row.cache_hit) === 1,
});

export const queryUsageOverview = async (
    c: Context<HonoCustomType>,
    requestedRange?: string
) => {
    const range = getRange(requestedRange);
    await ensureRequestLogsTable(c);
    const now = Date.now();
    const [totals, today, last7Days, last30Days] = await Promise.all([
        queryTotalsSince(c, now - RANGE_MS[range]),
        queryTotalsSince(c, startOfUtcDayMs(now)),
        queryTotalsSince(c, now - 7 * DAY_MS),
        queryTotalsSince(c, now - 30 * DAY_MS),
    ]);
    return {
        range,
        source: "d1",
        totals,
        windows: { today, last7Days, last30Days },
    };
};

export const queryUsageTrend = async (
    c: Context<HonoCustomType>,
    requestedRange?: string
) => {
    const range = getRange(requestedRange);
    await ensureRequestLogsTable(c);
    const hourly = range === "24h";
    const bucketMs = hourly ? 60 * 60 * 1000 : DAY_MS;
    const bucketCount = hourly ? 24 : RANGE_MS[range] / DAY_MS;
    const latestBucket = Math.floor(Date.now() / bucketMs) * bucketMs;
    const start = latestBucket - (bucketCount - 1) * bucketMs;
    const endExclusive = latestBucket + bucketMs;

    const { results } = await c.env.DB.prepare(
        `SELECT
            CAST(ts / ? AS INTEGER) * ? AS bucket_ts,
            COUNT(*) AS requests,
            COALESCE(SUM(success), 0) AS successes,
            COALESCE(SUM(total_cost), 0) AS total_cost,
            COALESCE(SUM(total_tokens), 0) AS total_tokens
         FROM request_logs
         WHERE ts >= ? AND ts < ?
         GROUP BY bucket_ts
         ORDER BY bucket_ts ASC`
    ).bind(bucketMs, bucketMs, start, endExclusive).all<Record<string, unknown>>();

    const byBucket = new Map<number, Record<string, unknown>>();
    for (const row of results ?? []) {
        byBucket.set(toNumber(row.bucket_ts), row);
    }

    return {
        range,
        bucket: hourly ? "1h" : "1d",
        points: Array.from({ length: bucketCount }, (_, index) => {
            const bucketTs = start + index * bucketMs;
            const row = byBucket.get(bucketTs);
            const requests = toNumber(row?.requests);
            const successes = toNumber(row?.successes);
            return {
                timestamp: new Date(bucketTs).toISOString(),
                requests,
                successes,
                failures: Math.max(0, requests - successes),
                successRate: requests > 0 ? successes / requests : 0,
                totalCost: toNumber(row?.total_cost),
                totalTokens: toNumber(row?.total_tokens),
            };
        }),
    };
};

export const queryUsageBreakdown = async (
    c: Context<HonoCustomType>,
    requestedRange?: string,
    requestedDimension?: string
) => {
    const range = getRange(requestedRange);
    const dimension = (requestedDimension && requestedDimension in BREAKDOWN_COLUMNS
        ? requestedDimension
        : "token") as AnalyticsBreakdownDimension;
    await ensureRequestLogsTable(c);
    const column = BREAKDOWN_COLUMNS[dimension];
    const { results } = await c.env.DB.prepare(
        `SELECT ${column} AS label, ${TOTALS_SELECT}
         FROM request_logs
         WHERE ts >= ? AND ${column} != ''
         GROUP BY label
         ORDER BY requests DESC, total_cost DESC
         LIMIT 12`
    ).bind(Date.now() - RANGE_MS[range]).all<Record<string, unknown>>();

    return {
        range,
        dimension,
        items: (results ?? []).map((row) => ({
            label: toText(row.label),
            ...rowToTotals(row),
        })),
    };
};

export const queryUsageEvents = async (
    c: Context<HonoCustomType>,
    requestedRange?: string,
    requestedLimit?: string
) => {
    const range = getRange(requestedRange);
    await ensureRequestLogsTable(c);
    const limit = Math.min(Math.max(Number(requestedLimit || 40) || 40, 1), 100);
    const { results } = await c.env.DB.prepare(
        `SELECT ${EVENT_SELECT} FROM request_logs
         WHERE ts >= ?
         ORDER BY ts DESC, id DESC
         LIMIT ?`
    ).bind(Date.now() - RANGE_MS[range], limit).all<Record<string, unknown>>();

    return {
        range,
        sampled: false,
        compatibilityWarning: undefined,
        items: (results ?? []).map(rowToEvent),
    };
};

const parseDateMs = (
    value: string | undefined,
    fieldKey: string,
    lang: string
): number | undefined => {
    if (!value) {
        return undefined;
    }
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) {
        throw new AnalyticsQueryValidationError(
            t(lang, "analytics.invalidFormat", { field: t(lang, fieldKey) })
        );
    }
    return date.getTime();
};

const escapeLike = (value: string): string => {
    return value.replace(/\\/g, "\\\\").replace(/%/g, "\\%").replace(/_/g, "\\_");
};

export const queryUsageLogRecords = async (
    c: Context<HonoCustomType>,
    params: UsageLogQueryParams
) => {
    const lang = c.get("lang") || "zh-CN";
    await ensureRequestLogsTable(c);
    const startMs = parseDateMs(params.start, "analytics.startTime", lang);
    const endMs = parseDateMs(params.end, "analytics.endTime", lang);
    if (startMs !== undefined && endMs !== undefined && startMs >= endMs) {
        throw new AnalyticsQueryValidationError(t(lang, "analytics.startBeforeEnd"));
    }
    const requestedPage = Math.min(Math.max(Number(params.page || 1) || 1, 1), 1000);
    const dimension = (params.dimension && params.dimension in LOG_FILTER_COLUMNS
        ? params.dimension
        : "token") as UsageLogFilterDimension;
    const keyword = params.keyword?.trim() || "";
    const result = params.result === "success" || params.result === "failure"
        ? params.result
        : "all";

    const clauses: string[] = [];
    const binds: Array<string | number> = [];
    if (startMs !== undefined) {
        clauses.push("ts >= ?");
        binds.push(startMs);
    } else if (endMs === undefined) {
        clauses.push("ts >= ?");
        binds.push(Date.now() - DAY_MS);
    }
    if (endMs !== undefined) {
        clauses.push("ts < ?");
        binds.push(endMs);
    }
    if (keyword) {
        clauses.push(`${LOG_FILTER_COLUMNS[dimension]} LIKE ? ESCAPE '\\'`);
        binds.push(`%${escapeLike(keyword)}%`);
    }
    if (result !== "all") {
        clauses.push("result = ?");
        binds.push(result);
    }
    const whereClause = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";

    const countRow = await c.env.DB.prepare(
        `SELECT COUNT(*) AS total FROM request_logs ${whereClause}`
    ).bind(...binds).first<Record<string, unknown>>();
    const total = toNumber(countRow?.total);
    const totalPages = total > 0 ? Math.ceil(total / USAGE_LOG_PAGE_SIZE) : 0;
    const page = totalPages > 0 ? Math.min(requestedPage, totalPages) : 1;
    const offset = (page - 1) * USAGE_LOG_PAGE_SIZE;

    const { results } = total > 0
        ? await c.env.DB.prepare(
            `SELECT ${EVENT_SELECT} FROM request_logs ${whereClause}
             ORDER BY ts DESC, id DESC
             LIMIT ? OFFSET ?`
        ).bind(...binds, USAGE_LOG_PAGE_SIZE, offset).all<Record<string, unknown>>()
        : { results: [] as Array<Record<string, unknown>> };

    return {
        sampled: false,
        dimension,
        keyword,
        result,
        startTime: startMs !== undefined ? new Date(startMs).toISOString() : "",
        endTime: endMs !== undefined ? new Date(endMs).toISOString() : "",
        compatibilityWarning: undefined,
        page,
        pageSize: USAGE_LOG_PAGE_SIZE,
        total,
        totalPages,
        count: (results ?? []).length,
        hasPrevPage: totalPages > 0 && page > 1,
        hasNextPage: totalPages > 0 && page < totalPages,
        items: (results ?? []).map(rowToEvent),
    };
};
