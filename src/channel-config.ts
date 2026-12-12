export const DEFAULT_CHANNEL_AUTO_RETRY = true;
export const DEFAULT_CHANNEL_AUTO_ROTATE = true;
export const DEFAULT_CHANNEL_ENABLED = true;
export const DEFAULT_CHANNEL_WEIGHT = 0;
export const MAX_CHANNEL_WEIGHT = 5;
export const DEFAULT_CHANNEL_MODEL_ENABLED = true;
export const DEFAULT_CLAUDE_API_VERSION = "2023-06-01";
export const MAX_CHANNEL_RETRIES = 3;
export const MAX_CHANNEL_FALLBACKS = 3;

export type NormalizedChannelConfig = Omit<ChannelConfig, "enabled" | "weight" | "api_keys" | "endpoints" | "auto_retry" | "auto_rotate" | "models" | "supported_models" | "deployment_mapper"> & {
    enabled: boolean;
    weight: number;
    api_keys: string[];
    endpoints: ChannelEndpoint[];
    auto_retry: boolean;
    auto_rotate: boolean;
    models: ChannelModelMapping[];
    supported_models: string[];
    deployment_mapper: Record<string, string>;
};

const normalizeChannelWeight = (weight: unknown): number => {
    if (typeof weight !== "number" || !Number.isFinite(weight)) {
        return DEFAULT_CHANNEL_WEIGHT;
    }

    const normalizedWeight = Math.trunc(weight);
    return Math.min(MAX_CHANNEL_WEIGHT, Math.max(DEFAULT_CHANNEL_WEIGHT, normalizedWeight));
};

const normalizeApiKeys = (config: Partial<ChannelConfig>): string[] => {
    const rawKeys = Array.isArray(config.api_keys)
        ? [...config.api_keys]
        : [];

    if (typeof config.api_key === "string") {
        rawKeys.unshift(config.api_key);
    }

    const normalizedKeys: string[] = [];
    const seen = new Set<string>();

    for (const key of rawKeys) {
        const trimmedKey = typeof key === "string" ? key.trim() : "";
        if (!trimmedKey || seen.has(trimmedKey)) {
            continue;
        }
        seen.add(trimmedKey);
        normalizedKeys.push(trimmedKey);
    }

    return normalizedKeys;
};

// ---- Multi-endpoint failover ----
// A channel carries an ordered endpoints list; each entry pairs a base URL
// with its own key. Legacy channels (single endpoint + api_keys[]) migrate
// to one entry per key on the same URL, preserving key-rotation behaviour.
export const normalizeEndpoints = (config: Partial<ChannelConfig>): ChannelEndpoint[] => {
    const out: ChannelEndpoint[] = [];
    const seenIds = new Set<string>();
    if (Array.isArray(config.endpoints)) {
        config.endpoints.forEach((raw, index) => {
            if (!raw || typeof raw !== "object") return;
            const endpoint = typeof raw.endpoint === "string" ? raw.endpoint.trim() : "";
            const apiKey = typeof raw.api_key === "string" ? raw.api_key.trim() : "";
            if (!endpoint || !apiKey) return;
            let id = typeof raw.id === "string" && raw.id.trim() ? raw.id.trim() : `ep-${index + 1}`;
            while (seenIds.has(id)) id = `${id}-${index + 1}`;
            seenIds.add(id);
            const entry: ChannelEndpoint = { id, endpoint, api_key: apiKey, enabled: raw.enabled !== false };
            if (typeof raw.label === "string" && raw.label.trim()) entry.label = raw.label.trim();
            out.push(entry);
        });
    }
    if (out.length > 0) return out;
    const legacyEndpoint = typeof config.endpoint === "string" ? config.endpoint.trim() : "";
    if (!legacyEndpoint) return out;
    normalizeApiKeys(config).forEach((key, index) => {
        out.push({ id: `ep-${index + 1}`, endpoint: legacyEndpoint, api_key: key, enabled: true });
    });
    return out;
};

export const enabledEndpoints = (config: Partial<ChannelConfig>): ChannelEndpoint[] =>
    normalizeEndpoints(config).filter((entry) => entry.enabled !== false);

// Cooldown after a failed attempt. 429 honours Retry-After (capped 10min,
// default 60s); 401/403 = dead key, 15min auth cooldown; 5xx/network 30s.
export const endpointCooldownMs = (status: number, retryAfterHeader?: string | null): number => {
    if (status === 429) {
        const retryAfter = Number(retryAfterHeader);
        if (Number.isFinite(retryAfter) && retryAfter > 0) {
            return Math.min(retryAfter * 1000, 600_000);
        }
        return 60_000;
    }
    if (status === 401 || status === 403) return 15 * 60_000;
    return 30_000;
};

export type EndpointHealthState = {
    status: "healthy" | "cooling" | "auth_failed" | "unknown";
    cooldownUntil: number | null; // epoch ms
};

// Order endpoints for an attempt: healthy (or expired-cooldown) first in
// configured order, then cooling ones by earliest expiry. If every endpoint
// is cooling, the earliest-expiring is still tried first (probe) so a
// channel is never hard-down purely from cooldown bookkeeping.
export const orderEndpointsForAttempt = (
    endpoints: ChannelEndpoint[],
    health: Map<string, EndpointHealthState>,
    now: number = Date.now(),
): ChannelEndpoint[] => {
    const ready: ChannelEndpoint[] = [];
    const cooling: ChannelEndpoint[] = [];
    for (const entry of endpoints) {
        const state = health.get(entry.id);
        if (state?.cooldownUntil && state.cooldownUntil > now) cooling.push(entry);
        else ready.push(entry);
    }
    cooling.sort((a, b) =>
        (health.get(a.id)?.cooldownUntil ?? 0) - (health.get(b.id)?.cooldownUntil ?? 0));
    return [...ready, ...cooling];
};

const normalizeDefaultParams = (defaultParams: unknown): Record<string, unknown> | undefined => {
    if (!defaultParams || typeof defaultParams !== "object" || Array.isArray(defaultParams)) {
        return undefined;
    }

    if (Object.keys(defaultParams).length === 0) {
        return undefined;
    }

    return defaultParams as Record<string, unknown>;
};

const normalizeLegacyModels = (config: Partial<ChannelConfig>): ChannelModelMapping[] => {
    const normalizedModels: ChannelModelMapping[] = [];
    const seenNames = new Set<string>();

    const pushModel = (
        modelId: string,
        modelName?: string,
        enabled = DEFAULT_CHANNEL_MODEL_ENABLED,
        defaultParams?: unknown
    ) => {
        const id = modelId.trim();
        const name = (modelName || modelId).trim();

        if (!id || !name || seenNames.has(name)) {
            return;
        }

        const normalizedDefaultParams = normalizeDefaultParams(defaultParams);
        const normalizedModel: ChannelModelMapping = { id, name, enabled };
        if (normalizedDefaultParams) {
            normalizedModel.default_params = normalizedDefaultParams;
        }

        seenNames.add(name);
        normalizedModels.push(normalizedModel);
    };

    if (Array.isArray(config.models)) {
        for (const model of config.models) {
            if (!model || typeof model !== "object") {
                continue;
            }

            const id = typeof model.id === "string" ? model.id : "";
            const name = typeof model.name === "string" ? model.name : id;
            const enabled = model.enabled !== false;
            pushModel(id, name, enabled, model.default_params);
        }
    }

    const deploymentMapper = config.deployment_mapper || {};
    const supportedModels = Array.isArray(config.supported_models)
        ? config.supported_models
        : [];

    for (const supportedModel of supportedModels) {
        if (typeof supportedModel !== "string") {
            continue;
        }

        pushModel(
            typeof deploymentMapper[supportedModel] === "string"
                ? deploymentMapper[supportedModel]
                : supportedModel,
            supportedModel,
        );
    }

    for (const [modelName, modelId] of Object.entries(deploymentMapper)) {
        if (typeof modelId !== "string") {
            continue;
        }
        pushModel(modelId, modelName);
    }

    return normalizedModels;
};

export const normalizeChannelConfig = (
    config: Partial<ChannelConfig>
): NormalizedChannelConfig => {
    const models = normalizeLegacyModels(config);
    const deploymentMapper = Object.fromEntries(
        models.map((model) => [model.name, model.id])
    );

    const endpoints = normalizeEndpoints(config);
    const firstEnabled = endpoints.find((entry) => entry.enabled !== false);
    return {
        name: config.name || "",
        type: config.type,
        endpoint: firstEnabled?.endpoint || config.endpoint || "",
        endpoints,
        enabled: config.enabled ?? DEFAULT_CHANNEL_ENABLED,
        weight: normalizeChannelWeight(config.weight),
        traffic_weight: Math.min(1000, Math.max(1, Number(config.traffic_weight) || 1)),
        api_key: firstEnabled?.api_key,
        api_keys: endpoints.filter((e) => e.enabled !== false).map((e) => e.api_key),
        auto_retry: config.auto_retry ?? DEFAULT_CHANNEL_AUTO_RETRY,
        auto_rotate: config.auto_rotate ?? DEFAULT_CHANNEL_AUTO_ROTATE,
        models,
        supported_models: models.map((model) => model.name),
        deployment_mapper: deploymentMapper,
        model_pricing: config.model_pricing,
    };
};

export const sanitizeChannelConfig = (
    config: Partial<ChannelConfig>
): ChannelConfig => {
    const normalized = normalizeChannelConfig(config);

    return {
        name: normalized.name,
        type: normalized.type,
        endpoint: normalized.endpoint,
        endpoints: normalized.endpoints,
        enabled: normalized.enabled,
        weight: normalized.weight,
        traffic_weight: normalized.traffic_weight,
        api_keys: normalized.api_keys,
        auto_retry: normalized.auto_retry,
        auto_rotate: normalized.auto_rotate,
        models: normalized.models,
        model_pricing: normalized.model_pricing,
    };
};
