import { Context } from "hono";

import {
    calculateCacheSavingsRaw,
    calculateRequestCostRaw,
    calculateTokenRateCostRaw,
} from "../billing";
import { CONSTANTS } from "../constants";
import { getJsonSetting } from "../utils";
import { getTokenRow } from "../storage/r2-config";

export type UsageCostResult = {
    totalCost: number;
    requestCost: number;
    inputCost: number;
    outputCost: number;
    cacheCost: number;
    cacheCreationCost: number;
    cacheSavings: number;
    pricingSource: "manual" | "channel" | "auto" | "none";
    hasPricing: boolean;
    // 扣费时已超出配额，本次用量未入账（usage 已顶到配额上限）
    quotaExceeded?: boolean;
}

const UNLIMITED_TOKEN_QUOTA = -1;

const normalizeBillingMode = (value: unknown): PricingBillingMode | undefined => {
    if (value === "volume" || value === "request") {
        return value;
    }

    return undefined;
};

const calculateFixedCostRaw = (value: unknown): number => {
    return calculateRequestCostRaw(value || 0);
};

const normalizeTokenQuota = (value: unknown): number => {
    if (typeof value === "number" && Number.isFinite(value)) {
        const normalizedValue = Math.round(value);
        return normalizedValue === UNLIMITED_TOKEN_QUOTA
            ? UNLIMITED_TOKEN_QUOTA
            : Math.max(0, normalizedValue);
    }

    if (typeof value === "string" && value.trim().length > 0) {
        const parsed = Number(value);
        if (Number.isFinite(parsed)) {
            return normalizeTokenQuota(parsed);
        }
    }

    return 0;
};

const normalizeTokenUsage = (value: unknown): number => {
    if (typeof value === "number" && Number.isFinite(value)) {
        return Math.max(0, Math.round(value));
    }

    if (typeof value === "string" && value.trim().length > 0) {
        const parsed = Number(value);
        if (Number.isFinite(parsed)) {
            return normalizeTokenUsage(parsed);
        }
    }

    return 0;
};

const hasPositivePricingValue = (value: unknown): boolean => {
    const parsed = typeof value === "string" ? Number(value) : value;
    return typeof parsed === "number" && Number.isFinite(parsed) && parsed > 0;
};

const pricingRequiresQuota = (pricing: ModelPricing | null): boolean => {
    if (!pricing) {
        return false;
    }

    return hasPositivePricingValue(pricing.request)
        || hasPositivePricingValue(pricing.input)
        || hasPositivePricingValue(pricing.output)
        || hasPositivePricingValue(pricing.cache)
        || hasPositivePricingValue(pricing.cacheCreation);
};

// 从定价映射中查找模型定价，键名匹配大小写不敏感
const findPricingInMap = (
    pricingMap: Record<string, ModelPricing> | null | undefined,
    model: string
): ModelPricing | null => {
    if (!pricingMap) return null;

    if (pricingMap[model]) {
        return pricingMap[model];
    }

    const normalizedModel = model.toLowerCase();
    for (const [key, value] of Object.entries(pricingMap)) {
        if (key.toLowerCase() === normalizedModel && value) {
            return value;
        }
    }

    return null;
};

// Token 工具对象
export const TokenUtils = {
    async updateUsage(c: Context<HonoCustomType>, key: string, usageAmount: number): Promise<boolean> {
        try {
            // Token config (incl. total_quota) lives in R2; the usage counter
            // lives in D1 so the increment stays atomic under concurrency.
            const tokenRow = await getTokenRow(c, key);
            if (!tokenRow) {
                return false;
            }
            try {
                JSON.parse(tokenRow.value) as ApiTokenData;
            } catch {
                return false;
            }

            await c.env.DB.prepare(
                `INSERT OR IGNORE INTO api_token_usage (key, usage) VALUES (?, 0)`
            ).bind(key).run();

            // Always record the actual delivered cost (usage may exceed
            // quota; the precheck then blocks the next request). Rejecting
            // the excess charge wrote off delivered usage for free.
            const result = await c.env.DB.prepare(
                `UPDATE api_token_usage
                 SET usage = usage + ?, updated_at = datetime('now')
                 WHERE key = ?`
            ).bind(Math.max(0, Math.round(usageAmount)), key).run();

            return Boolean(result.meta?.changes && result.meta.changes > 0);
        } catch (error) {
            console.error('Error updating token usage:', error);
            return false;
        }
    },
    async getPricing(
        c: Context<HonoCustomType>,
        model: string,
        channelConfig: ChannelConfig,
        // 可传入提前读取的全局定价映射，避免循环内 N+1 查询
        globalPricing: Record<string, ModelPricing> | null | undefined = undefined
    ): Promise<ModelPricing | null> {
        const resolved = await this.getPricingWithSource(c, model, channelConfig, globalPricing);
        return resolved?.pricing ?? null;
    },
    async getPricingWithSource(
        c: Context<HonoCustomType>,
        model: string,
        channelConfig: ChannelConfig,
        globalPricing: Record<string, ModelPricing> | null | undefined = undefined
    ): Promise<{ pricing: ModelPricing; source: "manual" | "channel" | "auto" } | null> {
        const channelPricing = findPricingInMap(channelConfig?.model_pricing, model);
        if (channelPricing && (pricingRequiresQuota(channelPricing) || channelPricing.billingMode)) {
            return { pricing: channelPricing, source: "channel" };
        }
        const globalPricingMap = globalPricing
            ?? await getJsonSetting<Record<string, ModelPricing>>(c, CONSTANTS.MODEL_PRICING_KEY);
        const global = findPricingInMap(globalPricingMap, model);
        if (!global) return null;
        return { pricing: global, source: global.source === "auto" ? "auto" : "manual" };
    },
    normalizeQuota(value: unknown): number {
        return normalizeTokenQuota(value);
    },
    hasRemainingQuota(totalQuota: unknown, usage: unknown): boolean {
        const normalizedTotalQuota = normalizeTokenQuota(totalQuota);
        const normalizedUsage = normalizeTokenUsage(usage);

        return normalizedTotalQuota === UNLIMITED_TOKEN_QUOTA
            || normalizedUsage < normalizedTotalQuota;
    },
    async modelRequiresPaidQuota(
        c: Context<HonoCustomType>,
        model: string,
        channelConfig: ChannelConfig,
        globalPricing: Record<string, ModelPricing> | null | undefined = undefined
    ): Promise<boolean> {
        const pricing = await this.getPricing(c, model, channelConfig, globalPricing);
        return pricingRequiresQuota(pricing);
    },

    async calculateUsageCost(
        c: Context<HonoCustomType>,
        model: string,
        targetChannelConfig: ChannelConfig,
        usage: Usage,
        fallbackModel?: string
    ): Promise<UsageCostResult> {
        let resolved = await this.getPricingWithSource(c, model, targetChannelConfig);
        if (!resolved && fallbackModel && fallbackModel !== model) {
            resolved = await this.getPricingWithSource(c, fallbackModel, targetChannelConfig);
        }
        const pricing = resolved?.pricing ?? null;
        const pricingSource = resolved?.source ?? "none";
        const empty = {
            totalCost: 0, requestCost: 0, inputCost: 0, outputCost: 0,
            cacheCost: 0, cacheCreationCost: 0, cacheSavings: 0,
            pricingSource, hasPricing: false,
        } as UsageCostResult;
        if (!pricing) return empty;

        const billingMode = normalizeBillingMode(pricing.billingMode);
        const hasVisiblePricing = Boolean(pricing.input || pricing.output || pricing.cache || pricing.cacheCreation);
        const isLegacyRequestOnly = !billingMode && !hasVisiblePricing && Boolean(pricing.request);
        const hasTokens = usage.prompt_tokens != null && usage.completion_tokens != null;
        const cachedTokens = Math.max(0, usage.cached_tokens || 0);
        const creationTokens = Math.max(0, usage.cache_creation_tokens || 0);

        if (billingMode === "request" || isLegacyRequestOnly) {
            // USD per request. input = base fee; cache/cacheCreation are
            // extra fixed fees charged only when those tokens occurred.
            const inputCost = calculateFixedCostRaw(isLegacyRequestOnly ? pricing.request : pricing.input);
            const outputCost = isLegacyRequestOnly ? 0 : calculateFixedCostRaw(pricing.output);
            const cacheCost = !isLegacyRequestOnly && cachedTokens > 0 ? calculateFixedCostRaw(pricing.cache) : 0;
            const cacheCreationCost = !isLegacyRequestOnly && creationTokens > 0 ? calculateFixedCostRaw(pricing.cacheCreation) : 0;
            return {
                ...empty,
                totalCost: inputCost + outputCost + cacheCost + cacheCreationCost,
                inputCost, outputCost, cacheCost, cacheCreationCost,
                hasPricing: true,
            };
        }

        if (!hasTokens) return empty;
        // prompt_tokens is uncached input (normalizers exclude cached read;
        // Claude creation is separate). Never charge cached at input rate.
        const inputCost = calculateTokenRateCostRaw(usage.prompt_tokens!, pricing.input);
        const outputCost = calculateTokenRateCostRaw(usage.completion_tokens!, pricing.output);
        const cacheCost = cachedTokens > 0
            ? calculateTokenRateCostRaw(cachedTokens, pricing.cache ?? pricing.input)
            : 0;
        const cacheCreationCost = creationTokens > 0
            ? calculateTokenRateCostRaw(creationTokens, pricing.cacheCreation ?? pricing.input)
            : 0;
        const cacheSavings = cachedTokens > 0 && pricing.cache
            ? calculateCacheSavingsRaw(cachedTokens, pricing.input, pricing.cache)
            : 0;
        return {
            ...empty,
            totalCost: inputCost + outputCost + cacheCost + cacheCreationCost,
            inputCost, outputCost, cacheCost, cacheCreationCost, cacheSavings,
            hasPricing: hasVisiblePricing,
        };
    },

    async processUsage(
        c: Context<HonoCustomType>,
        apiKey: string,
        model: string,
        targetChannelKey: string,
        targetChannelConfig: ChannelConfig,
        usage: Usage,
        fallbackModel?: string
    ): Promise<UsageCostResult> {
        const costResult = await this.calculateUsageCost(c, model, targetChannelConfig, usage, fallbackModel);

        if (costResult.hasPricing) {
            const applied = await this.updateUsage(c, apiKey, costResult.totalCost);

            // Never log any part of the raw token key.
            if (!applied) {
                costResult.quotaExceeded = true;
                console.warn(
                    `Quota exceeded for token, usage charge not applied, `
                    + `Model: ${model}, Cost: ${costResult.totalCost}`
                );
            } else {
                console.log(
                    `Model: ${model}, Channel: ${targetChannelKey}, `
                    + `Cost: ${costResult.totalCost} (request: ${costResult.requestCost}, `
                    + `input: ${costResult.inputCost}, cache: ${costResult.cacheCost}, `
                    + `output: ${costResult.outputCost})`
                );
            }
        } else {
            console.warn(`No pricing found for model: ${model} in channel: ${targetChannelKey}`);
        }

        return costResult;
    }
};
