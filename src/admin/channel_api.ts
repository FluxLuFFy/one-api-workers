import { Context } from "hono"
import { contentJson, OpenAPIRoute } from 'chanfana';
import { z } from 'zod';

import { CommonErrorResponse, CommonSuccessfulResponse } from "../model";
import {
    DEFAULT_CLAUDE_API_VERSION,
    type NormalizedChannelConfig,
    normalizeChannelConfig,
    sanitizeChannelConfig,
} from "../channel-config";
import { buildAzureTargetUrlFromPath } from "../providers/shared/azure-target-url";
import { buildPrefixedTargetUrl } from "../providers/shared/prefixed-target-url";
import {
    listEndpointHealth,
    resetEndpointHealth,
} from "../endpoint-health";
import {
    enabledEndpoints,
} from "../channel-config";
import {
    deleteChannelRow,
    getChannelRows,
    listChannelRows,
    putChannelRow,
} from "../storage/r2-config";

const ChannelModelSchema = z.object({
    id: z.string().describe('Upstream model ID'),
    name: z.string().describe('External model name exposed by this proxy'),
    enabled: z.boolean().optional().describe('Whether this model is available for routing'),
    default_params: z.record(z.string(), z.unknown()).optional().describe('Default request parameters applied when callers do not provide them'),
});

const ChannelEndpointSchema = z.object({
    id: z.string().describe('Stable endpoint id'),
    label: z.string().optional().describe('Display label'),
    endpoint: z.string().describe('Base URL for this upstream'),
    api_key: z.string().describe('API key paired with this endpoint'),
    enabled: z.boolean().optional().describe('Whether this endpoint participates in failover'),
});

const parseFetchedModels = (payload: any): ChannelModelMapping[] => {
    const rawModels = Array.isArray(payload)
        ? payload
        : Array.isArray(payload?.data)
            ? payload.data
            : Array.isArray(payload?.models)
                ? payload.models
                : [];

    const normalizedModels: ChannelModelMapping[] = [];
    const seenIds = new Set<string>();

    for (const rawModel of rawModels) {
        if (typeof rawModel === "string") {
            const id = rawModel.trim();
            if (!id || seenIds.has(id)) {
                continue;
            }
            seenIds.add(id);
            normalizedModels.push({ id, name: id, enabled: true });
            continue;
        }

        if (!rawModel || typeof rawModel !== "object") {
            continue;
        }

        const id = (
            typeof rawModel.id === "string" ? rawModel.id
                : typeof rawModel.model === "string" ? rawModel.model
                    : typeof rawModel.name === "string" ? rawModel.name
                        : ""
        ).trim();

        if (!id || seenIds.has(id)) {
            continue;
        }

        const name = (
            typeof rawModel.display_name === "string" ? rawModel.display_name
                : typeof rawModel.name === "string" ? rawModel.name
                    : id
        ).trim() || id;

        seenIds.add(id);
        normalizedModels.push({ id, name: name || id, enabled: true });
    }

    return normalizedModels;
};

const buildModelsFetchRequest = (
    config: NormalizedChannelConfig,
    apiKey: string
): Request => {
    let targetUrl: URL;
    const headers = new Headers({
        "Accept": "application/json",
    });

    switch (config.type) {
        case "azure-openai":
        case "azure-openai-audio":
        case "azure-openai-responses":
            targetUrl = buildAzureTargetUrlFromPath(config.endpoint, "/v1/models");
            headers.set("api-key", apiKey);
            break;
        case "claude":
            targetUrl = buildPrefixedTargetUrl(config.endpoint, "/v1/models");
            headers.set("x-api-key", apiKey);
            headers.set("anthropic-version", DEFAULT_CLAUDE_API_VERSION);
            break;
        case "openai":
        case "gemini":
        case "openai-audio":
        case "openai-responses":
        case "claude-to-openai":
        default:
            targetUrl = buildPrefixedTargetUrl(config.endpoint, "/v1/models", "/v1", config.type);
            headers.set("Authorization", `Bearer ${apiKey}`);
            break;
    }

    return new Request(targetUrl, {
        method: "GET",
        headers,
    });
};

const fetchModelsFromChannel = async (
    config: ChannelConfig
): Promise<ChannelModelMapping[]> => {
    const normalizedConfig = normalizeChannelConfig(config);

    if (!normalizedConfig.type) {
        throw new Error("Channel type is required");
    }
    const endpoints = enabledEndpoints(normalizedConfig);
    if (endpoints.length === 0) {
        throw new Error("At least one enabled endpoint with an API key is required");
    }

    let lastError = "Failed to fetch models from upstream";

    for (const entry of endpoints) {
        const response = await fetch(buildModelsFetchRequest(
            { ...normalizedConfig, endpoint: entry.endpoint }, entry.api_key));

        if (!response.ok) {
            const errorText = await response.text();
            lastError = errorText || `Upstream returned ${response.status}`;
            continue;
        }

        const responseJson = await response.json();
        return parseFetchedModels(responseJson);
    }

    throw new Error(lastError);
};


// ---- Upstream API auto-detection (chat completions vs responses) ----

export type ApiProbeResult = {
    supported: boolean | null; // null = inconclusive (auth/model/network)
    status: number;
    detail: string;
};

export type ChannelDetectResult = {
    chat: ApiProbeResult;
    responses: ApiProbeResult;
    current_type: string | null;
    recommended_type: string | null;
    mismatch: boolean;
    model_probed: string | null;
};

const OPENAI_FAMILY_PAIRS: Record<string, { chat: string; responses: string }> = {
    "openai": { chat: "openai", responses: "openai-responses" },
    "openai-responses": { chat: "openai", responses: "openai-responses" },
    "azure-openai": { chat: "azure-openai", responses: "azure-openai-responses" },
    "azure-openai-responses": { chat: "azure-openai", responses: "azure-openai-responses" },
};

const classifyProbe = (status: number, bodyText: string): ApiProbeResult => {
    const detail = bodyText.replace(/\s+/g, " ").slice(0, 200);
    if (status >= 200 && status < 300) {
        return { supported: true, status, detail: "ok" };
    }
    if (status === 404 || status === 405 || status === 501) {
        return { supported: false, status, detail };
    }
    const lower = bodyText.toLowerCase();
    if (
        lower.includes("not found")
        || lower.includes("unsupported")
        || lower.includes("unknown endpoint")
        || lower.includes("no route")
        || lower.includes("invalid url")
    ) {
        return { supported: false, status, detail };
    }
    // 401/403 (auth), 400 (model/param), 429, 5xx: endpoint may exist,
    // the probe just could not prove it either way.
    return { supported: null, status, detail };
};

const probeUpstreamApi = async (
    config: NormalizedChannelConfig,
    apiKey: string,
    kind: "chat" | "responses",
    modelId: string
): Promise<ApiProbeResult> => {
    const isAzure = (config.type || "").startsWith("azure-");
    const path = kind === "chat" ? "/v1/chat/completions" : "/v1/responses";
    const targetUrl = isAzure
        ? buildAzureTargetUrlFromPath(config.endpoint, path)
        : buildPrefixedTargetUrl(config.endpoint, path, "/v1", config.type);
    const headers = new Headers({ "Content-Type": "application/json" });
    if (isAzure) {
        headers.set("api-key", apiKey);
    } else {
        headers.set("Authorization", `Bearer ${apiKey}`);
    }
    const body = kind === "chat"
        ? { model: modelId, messages: [{ role: "user", content: "ping" }], max_tokens: 1 }
        : { model: modelId, input: "ping", max_output_tokens: 16 };
    try {
        const response = await fetch(targetUrl, {
            method: "POST",
            headers,
            body: JSON.stringify(body),
        });
        const text = await response.text();
        return classifyProbe(response.status, text);
    } catch (error) {
        return {
            supported: null,
            status: 0,
            detail: error instanceof Error ? error.message.slice(0, 200) : "network error",
        };
    }
};

export const detectChannelApi = async (
    rawConfig: ChannelConfig
): Promise<ChannelDetectResult> => {
    const config = normalizeChannelConfig(rawConfig);
    const pair = OPENAI_FAMILY_PAIRS[config.type || ""] || OPENAI_FAMILY_PAIRS["openai"];
    const modelId = config.models.find((model) => model.enabled !== false)?.id
        || config.models[0]?.id
        || null;
    const inconclusive: ApiProbeResult = {
        supported: null,
        status: 0,
        detail: "no model configured to probe with",
    };
    const firstEndpoint = enabledEndpoints(config)[0];
    if (!modelId || !firstEndpoint) {
        return {
            chat: inconclusive,
            responses: inconclusive,
            current_type: config.type || null,
            recommended_type: null,
            mismatch: false,
            model_probed: modelId,
        };
    }
    const probeConfig = { ...config, endpoint: firstEndpoint.endpoint };
    const [chat, responses] = await Promise.all([
        probeUpstreamApi(probeConfig, firstEndpoint.api_key, "chat", modelId),
        probeUpstreamApi(probeConfig, firstEndpoint.api_key, "responses", modelId),
    ]);

    let recommended: string | null = null;
    if (chat.supported && !responses.supported) {
        recommended = pair.chat;
    } else if (responses.supported && !chat.supported) {
        recommended = pair.responses;
    } else if (chat.supported && responses.supported) {
        recommended = config.type === pair.responses ? pair.responses : pair.chat;
    }

    const configuredKind = config.type === pair.responses ? "responses" : "chat";
    const mismatch = Boolean(
        recommended
        && recommended !== config.type
        && (configuredKind === "chat" ? chat : responses).supported === false
    );

    return {
        chat,
        responses,
        current_type: config.type || null,
        recommended_type: recommended,
        mismatch,
        model_probed: modelId,
    };
};

export class ChannelDetectEndpoint extends OpenAPIRoute {
    schema = {
        tags: ['Admin API'],
        summary: 'Probe whether a channel upstream supports chat completions and/or responses',
        request: {
            body: {
                content: {
                    'application/json': {
                        schema: z.object({
                            channel_key: z.string().optional(),
                            name: z.string().optional(),
                            type: z.string().optional(),
                            endpoint: z.string().optional(),
                            api_key: z.string().optional(),
                            api_keys: z.array(z.string()).optional(),
                            endpoints: z.array(ChannelEndpointSchema).optional(),
                            models: z.array(ChannelModelSchema).optional(),
                        }),
                    },
                },
            },
        },
        responses: {
            ...CommonSuccessfulResponse(z.object({
                chat: z.object({ supported: z.boolean().nullable(), status: z.number(), detail: z.string() }),
                responses: z.object({ supported: z.boolean().nullable(), status: z.number(), detail: z.string() }),
                current_type: z.string().nullable(),
                recommended_type: z.string().nullable(),
                mismatch: z.boolean(),
                model_probed: z.string().nullable(),
            })),
            ...CommonErrorResponse,
        },
    };

    async handle(c: Context<HonoCustomType>) {
        const rawConfig = await c.req.json<ChannelConfig & { channel_key?: string }>();
        let config = rawConfig;
        if (!config.endpoint && rawConfig.channel_key) {
            // Probe a saved channel server-side so its key never leaves
            // the Worker (read-only; config is not modified).
            const [row] = await getChannelRows(c, [rawConfig.channel_key]);
            if (!row) {
                return c.text('Channel not found', 404);
            }
            config = JSON.parse(row.value) as ChannelConfig;
        }
        if (!config.endpoint) {
            return c.text('Channel endpoint is required', 400);
        }
        const result = await detectChannelApi(config);
        return {
            success: true,
            data: result,
        } as CommonResponse;
    }
}

// 获取所有 Channel 配置
export class ChannelGetEndpoint extends OpenAPIRoute {
    schema = {
        tags: ['Admin API'],
        summary: 'Get all channel configurations',
        responses: {
            ...CommonSuccessfulResponse(z.array(z.object({
                key: z.string(),
                value: z.string(),
                created_at: z.string(),
                updated_at: z.string(),
            }))),
            ...CommonErrorResponse,
        },
    };

    async handle(c: Context<HonoCustomType>) {
        // Channel configs live in R2; sort in code like the old SQL did:
        // weight DESC, created_at DESC, key ASC.
        const rows = await listChannelRows(c);
        const weightOf = (row: ChannelConfigRow): number => {
            try {
                const weight = Number(JSON.parse(row.value)?.weight);
                return Number.isFinite(weight) ? Math.trunc(weight) : 0;
            } catch {
                return 0;
            }
        };
        rows.sort((a, b) =>
            weightOf(b) - weightOf(a)
            || b.created_at.localeCompare(a.created_at)
            || a.key.localeCompare(b.key)
        );

        return {
            success: true,
            data: rows
        } as CommonResponse;
    }
}

// 创建或更新 Channel 配置
export class ChannelUpsertEndpoint extends OpenAPIRoute {
    schema = {
        tags: ['Admin API'],
        summary: 'Create or update channel configuration',
        request: {
            params: z.object({
                key: z.string().describe('Channel key'),
            }),
            body: {
                content: {
                    'application/json': {
                        schema: z.object({
                            name: z.string().describe('Channel name'),
                            type: z.string().describe('Channel type'),
                            endpoint: z.string().describe('API endpoint'),
                            enabled: z.boolean().optional().describe('Whether this channel participates in request routing'),
                            weight: z.number().int().min(0).max(5).optional().describe('Priority tier P0-P5'),
                            traffic_weight: z.number().min(1).max(1000).optional().describe('Weighted share within priority tier'),
                            api_key: z.string().optional().describe('Deprecated single API key'),
                            api_keys: z.array(z.string()).optional().describe('Legacy API keys for the single endpoint'),
                            endpoints: z.array(ChannelEndpointSchema).optional().describe('Ordered endpoints with paired keys; failover on 429/401/403'),
                            auto_retry: z.boolean().optional().describe('Automatically retry the channel up to 3 times on retryable failures'),
                            auto_rotate: z.boolean().optional().describe('When retrying, randomly rotate to other API keys in the same channel'),
                            models: z.array(ChannelModelSchema).optional().describe('External model name to upstream model ID mappings'),
                            supported_models: z.array(z.string()).optional().describe('Deprecated supported request model list'),
                            deployment_mapper: z.record(z.string(), z.string()).optional().describe('Deprecated model deployment mapping'),
                            model_pricing: z.record(z.string(), z.object({
                                billingMode: z.enum(["volume", "request"]).optional().describe('Billing mode: volume = per 1M tokens, request = fixed per successful response'),
                                input: z.number().optional().describe('Input price: per 1M tokens in volume mode, fixed per success in request mode'),
                                output: z.number().optional().describe('Output price: per 1M tokens in volume mode, fixed per success in request mode'),
                                cache: z.number().optional().describe('Cache-read price USD per 1M tokens'),
                                cacheCreation: z.number().optional().describe('Cache-write price USD per 1M tokens'),
                                request: z.number().optional().describe('Legacy fixed request price, kept for backward compatibility'),
                            })).optional().describe('Custom model pricing for this channel'),
                        }),
                    },
                },
            },
        },
        responses: {
            ...CommonSuccessfulResponse(z.object({
                saved: z.boolean(),
                type: z.string().nullable(),
                auto_corrected: z.boolean(),
                detect: z.unknown().nullable(),
            })),
            ...CommonErrorResponse,
        },
    };

    async handle(c: Context<HonoCustomType>) {
        const { key } = c.req.param();
        const rawConfig = await c.req.json<ChannelConfig & { auto_detect?: boolean }>();
        const config = sanitizeChannelConfig(rawConfig);

        if (!config.name) {
            return c.text('Channel name is required', 400);
        }
        if (enabledEndpoints(config).length === 0) {
            return c.text('At least one enabled endpoint with an API key is required', 400);
        }

        // Auto-detect: for OpenAI-family channels, probe the upstream and
        // correct the type only when the configured API clearly does not
        // work and the other one clearly does. Opt out with auto_detect:false.
        let detect: ChannelDetectResult | null = null;
        let autoCorrected = false;
        if (rawConfig.auto_detect !== false && OPENAI_FAMILY_PAIRS[config.type || ""]) {
            try {
                detect = await detectChannelApi(config);
                if (detect.mismatch && detect.recommended_type) {
                    config.type = detect.recommended_type as ChannelConfig["type"];
                    autoCorrected = true;
                }
            } catch (error) {
                console.warn('Channel API auto-detect failed:', error);
            }
        }

        // Channel config is stored as one JSON object in R2.
        try {
            await putChannelRow(c, key, JSON.stringify(config));
        } catch (error) {
            console.error('Failed to upsert channel config:', error);
            return c.text('Failed to upsert channel config', 500);
        }

        // Read back and verify what was actually persisted, so a save can
        // never report success while storage holds something else.
        const [savedRow] = await getChannelRows(c, [key]);
        let savedType: string | null = null;
        try {
            savedType = savedRow ? (JSON.parse(savedRow.value)?.type ?? null) : null;
        } catch {
            savedType = null;
        }
        if (!savedRow || savedType !== (config.type ?? null)) {
            return c.text(
                `Channel save verification failed: stored type is ${savedType ?? "missing"}, expected ${config.type ?? "missing"}`,
                500
            );
        }

        return {
            success: true,
            data: {
                saved: true,
                type: config.type ?? null,
                auto_corrected: autoCorrected,
                detect,
            }
        } as CommonResponse;
    }
}

export class ChannelFetchModelsEndpoint extends OpenAPIRoute {
    schema = {
        tags: ['Admin API'],
        summary: 'Fetch upstream model list for a channel config',
        request: {
            body: {
                content: {
                    'application/json': {
                        schema: z.object({
                            channel_key: z.string().optional(),
                            name: z.string().optional(),
                            type: z.string().optional(),
                            endpoint: z.string().optional(),
                            enabled: z.boolean().optional(),
                            weight: z.number().int().min(0).max(5).optional(),
                            traffic_weight: z.number().min(1).max(1000).optional(),
                            api_key: z.string().optional(),
                            api_keys: z.array(z.string()).optional(),
                            endpoints: z.array(ChannelEndpointSchema).optional(),
                            auto_retry: z.boolean().optional(),
                            auto_rotate: z.boolean().optional(),
                            models: z.array(ChannelModelSchema).optional(),
                            supported_models: z.array(z.string()).optional(),
                            deployment_mapper: z.record(z.string(), z.string()).optional(),
                            model_pricing: z.record(z.string(), z.object({
                                billingMode: z.enum(["volume", "request"]).optional(),
                                input: z.number().optional(),
                                output: z.number().optional(),
                                cache: z.number().optional(),
                                cacheCreation: z.number().optional(),
                                request: z.number().optional(),
                            })).optional(),
                        }),
                    },
                },
            },
        },
        responses: {
            ...CommonSuccessfulResponse(z.array(ChannelModelSchema)),
            ...CommonErrorResponse,
        },
    };

    async handle(c: Context<HonoCustomType>) {
        const rawConfig = await c.req.json<ChannelConfig>();

        try {
            const models = await fetchModelsFromChannel(rawConfig);
            return {
                success: true,
                data: models,
            } as CommonResponse;
        } catch (error) {
            const message = error instanceof Error ? error.message : "Failed to fetch models";
            return c.text(message, 502);
        }
    }
}

// 删除 Channel 配置
export class ChannelDeleteEndpoint extends OpenAPIRoute {
    schema = {
        tags: ['Admin API'],
        summary: 'Delete channel configuration',
        request: {
            params: z.object({
                key: z.string().describe('Channel key'),
            }),
        },
        responses: {
            ...CommonSuccessfulResponse(z.boolean()),
            ...CommonErrorResponse,
        },
    };

    async handle(c: Context<HonoCustomType>) {
        const { key } = c.req.param();

        await deleteChannelRow(c, key);

        return {
            success: true,
            data: true
        } as CommonResponse;
    }
}

export class ChannelEndpointHealthEndpoint extends OpenAPIRoute {
    schema = {
        tags: ['Admin API'],
        summary: 'Per-endpoint health/cooldown state for a channel',
        request: { params: z.object({ key: z.string() }) },
        responses: { ...CommonSuccessfulResponse(z.array(z.object({
            endpoint_id: z.string(),
            status: z.enum(["healthy", "cooling", "auth_failed", "unknown"]),
            last_status: z.number().nullable(),
            last_error: z.string().nullable(),
            cooldown_until: z.string().nullable(),
            updated_at: z.string().nullable(),
        }))), ...CommonErrorResponse },
    };
    async handle(c: Context<HonoCustomType>) {
        const { key } = c.req.param();
        const [row] = await getChannelRows(c, [key]);
        if (!row) return c.text('Channel not found', 404);
        let ids: string[] = [];
        try {
            const config = normalizeChannelConfig(JSON.parse(row.value) as ChannelConfig);
            ids = config.endpoints.map((entry) => entry.id);
        } catch { ids = []; }
        return { success: true, data: await listEndpointHealth(c, key, ids) } as CommonResponse;
    }
}

export class ChannelEndpointHealthResetEndpoint extends OpenAPIRoute {
    schema = {
        tags: ['Admin API'],
        summary: 'Clear cooldown for one channel endpoint',
        request: { params: z.object({ key: z.string(), endpointId: z.string() }) },
        responses: { ...CommonSuccessfulResponse(z.boolean()), ...CommonErrorResponse },
    };
    async handle(c: Context<HonoCustomType>) {
        const { key, endpointId } = c.req.param();
        await resetEndpointHealth(c, key, endpointId);
        return { success: true, data: true } as CommonResponse;
    }
}
