import { Context } from "hono";
import { getJsonSetting, saveSetting } from "./utils";

export type GatewayFeatures = {
    cache: { enabled: boolean; ttlSeconds: number };
    guardrails: {
        scrubPii: boolean;
        blockedKeywords: string[];
        blockedModels: string[];
        maxOutputTokens: number; // 0 = no cap
    };
};

export const DEFAULT_FEATURES: GatewayFeatures = {
    cache: { enabled: false, ttlSeconds: 3600 },
    guardrails: { scrubPii: false, blockedKeywords: [], blockedModels: [], maxOutputTokens: 0 },
};

const KEY = "GATEWAY_FEATURES_CONFIG";

export const normalizeFeatures = (value: any): GatewayFeatures => ({
    cache: {
        enabled: value?.cache?.enabled === true,
        ttlSeconds: Math.min(86400, Math.max(60, Number(value?.cache?.ttlSeconds) || 3600)),
    },
    guardrails: {
        scrubPii: value?.guardrails?.scrubPii === true,
        blockedKeywords: Array.isArray(value?.guardrails?.blockedKeywords)
            ? value.guardrails.blockedKeywords.filter((x: any) => typeof x === "string" && x.trim()).slice(0, 100) : [],
        blockedModels: Array.isArray(value?.guardrails?.blockedModels)
            ? value.guardrails.blockedModels.filter((x: any) => typeof x === "string" && x.trim()).slice(0, 100) : [],
        maxOutputTokens: Math.max(0, Math.floor(Number(value?.guardrails?.maxOutputTokens) || 0)),
    },
});

export const getFeatures = async (c: Context<HonoCustomType>): Promise<GatewayFeatures> => {
    try {
        return normalizeFeatures(await getJsonSetting(c, KEY));
    } catch {
        return DEFAULT_FEATURES;
    }
};

export const saveFeatures = async (c: Context<HonoCustomType>, value: unknown): Promise<GatewayFeatures> => {
    const normalized = normalizeFeatures(value);
    await saveSetting(c, KEY, JSON.stringify(normalized));
    return normalizeFeatures(await getJsonSetting(c, KEY));
};

/** Guardrails-lite: PII/secret scrubbing for outbound prompt text. */
export const scrubPiiText = (text: string): string => text
    .replace(/\bsk-[A-Za-z0-9_-]{16,}\b/g, "[REDACTED_API_KEY]")
    .replace(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, "[REDACTED_EMAIL]")
    .replace(/\b(?:\d[ -]*?){13,16}\b/g, "[REDACTED_CARD]")
    .replace(/\b(?:\+?\d{1,3}[ -]?)?(?:\(?\d{3}\)?[ -]?)\d{3}[ -]?\d{4}\b/g, "[REDACTED_PHONE]");

export const scrubBodyPii = (value: any): any => {
    if (typeof value === "string") return scrubPiiText(value);
    if (Array.isArray(value)) return value.map(scrubBodyPii);
    if (value && typeof value === "object") {
        return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, scrubBodyPii(v)]));
    }
    return value;
};
