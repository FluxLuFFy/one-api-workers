import { Context } from "hono";
import { OpenAPIRoute } from 'chanfana';
import { z } from 'zod';
import { getJsonSetting, saveSetting } from "../utils";
import { CONSTANTS } from "../constants";
import { CommonErrorResponse, CommonSuccessfulResponse } from "../model";

const pricingBillingModeSchema = z.enum(["volume", "request"]);

const pricingModelSchema = z.object({
    billingMode: pricingBillingModeSchema.optional(),
    input: z.number().optional(),
    output: z.number().optional(),
    cache: z.number().optional(),
    cacheCreation: z.number().optional(),
    source: z.enum(["manual", "auto"]).optional(),
    request: z.number().optional(),
});

const toPositiveNumber = (value: unknown): number | undefined => {
    if (typeof value !== "number" || !Number.isFinite(value)) {
        return undefined;
    }

    return value > 0 ? value : undefined;
};

const normalizeBillingMode = (value: unknown): PricingBillingMode | undefined => {
    if (value === "volume" || value === "request") {
        return value;
    }

    return undefined;
};

const sanitizePricingConfig = (
    config: Record<string, Partial<ModelPricing>> | null | undefined
): Record<string, Partial<ModelPricing>> => {
    if (!config || typeof config !== "object") {
        return {};
    }

    const normalizedEntries: Array<[string, Partial<ModelPricing>]> = [];

    Object.entries(config).forEach(([model, pricing]) => {
        const normalizedModel = model.trim();
        if (!normalizedModel || !pricing || typeof pricing !== "object") {
            return;
        }

        const normalizedPricing: Partial<ModelPricing> = {};
        const input = toPositiveNumber(pricing.input);
        const output = toPositiveNumber(pricing.output);
        const cache = toPositiveNumber(pricing.cache);
        const cacheCreation = toPositiveNumber(pricing.cacheCreation);
        const request = toPositiveNumber(pricing.request);
        const billingMode = normalizeBillingMode(pricing.billingMode);
        const hasVisiblePricing = input !== undefined || output !== undefined || cache !== undefined || cacheCreation !== undefined;
        const isRequestMode = billingMode === "request";

        // 旧版仅配置了 request 的场景，直接迁移为新版按次计费。
        if (!billingMode && request !== undefined && !hasVisiblePricing) {
            normalizedEntries.push([
                normalizedModel,
                {
                    billingMode: "request",
                    input: request,
                },
            ]);
            return;
        }

        if (input !== undefined) {
            normalizedPricing.input = input;
        }
        if (output !== undefined) {
            normalizedPricing.output = output;
        }
        if (cache !== undefined) {
            normalizedPricing.cache = cache;
        }
        if (cacheCreation !== undefined) {
            normalizedPricing.cacheCreation = cacheCreation;
        }
        if (pricing.source === "auto" || pricing.source === "manual") {
            normalizedPricing.source = pricing.source;
        }

        // 只有旧版未声明 billingMode 的配置才保留 request，
        // 避免和新版按量/按次模式混用。
        if (!billingMode && request !== undefined) {
            normalizedPricing.request = request;
        }

        if ((isRequestMode || hasVisiblePricing) && (!normalizedPricing.request || billingMode)) {
            normalizedPricing.billingMode = billingMode || "volume";
        }

        if (Object.keys(normalizedPricing).length === 0) {
            return;
        }

        normalizedEntries.push([normalizedModel, normalizedPricing]);
    });

    return Object.fromEntries(normalizedEntries);
};

// Pricing 获取配置 API
export class PricingGetEndpoint extends OpenAPIRoute {
    schema = {
        tags: ['Admin API'],
        summary: 'Get global pricing configuration',
        responses: {
            ...CommonSuccessfulResponse(z.record(z.string(), pricingModelSchema)),
            ...CommonErrorResponse,
        },
    };

    async handle(c: Context<HonoCustomType>) {
        const pricingConfig = await getJsonSetting<Record<string, ModelPricing>>(
            c,
            CONSTANTS.MODEL_PRICING_KEY
        );

        return {
            success: true,
            data: sanitizePricingConfig(pricingConfig)
        } as CommonResponse;
    }
}

// Pricing 更新配置 API
export class PricingUpdateEndpoint extends OpenAPIRoute {
    schema = {
        tags: ['Admin API'],
        summary: 'Update global pricing configuration',
        request: {
            body: {
                content: {
                    'application/json': {
                        schema: z.record(z.string(), pricingModelSchema),
                    }
                }
            }
        },
        responses: {
            ...CommonSuccessfulResponse(),
            ...CommonErrorResponse,
        },
    };

    async handle(c: Context<HonoCustomType>) {
        const body = await c.req.json<Record<string, Partial<ModelPricing>>>();
        const normalizedConfig = sanitizePricingConfig(body);

        await saveSetting(
            c,
            CONSTANTS.MODEL_PRICING_KEY,
            JSON.stringify(normalizedConfig)
        );

        const readBack = sanitizePricingConfig(
            await getJsonSetting<Record<string, ModelPricing>>(c, CONSTANTS.MODEL_PRICING_KEY)
        );
        return {
            success: true,
            message: "Pricing config updated successfully",
            data: readBack,
        } as CommonResponse;
    }
}

// --- Phase 1b: auto-sync from LiteLLM public price list (data only) ---
const LITELLM_PRICES_URL =
    "https://raw.githubusercontent.com/BerriAI/litellm/main/model_prices_and_context_window.json";

export const mapLiteLlmEntry = (entry: Record<string, unknown>): Partial<ModelPricing> | null => {
    const per1M = (v: unknown) => typeof v === "number" && Number.isFinite(v) && v > 0
        ? Math.round(v * 1_000_000 * 1e6) / 1e6 : undefined;
    const input = per1M(entry.input_cost_per_token);
    const output = per1M(entry.output_cost_per_token);
    const cache = per1M(entry.cache_read_input_token_cost);
    const cacheCreation = per1M(entry.cache_creation_input_token_cost);
    if (input === undefined && output === undefined) return null;
    return {
        billingMode: "volume",
        ...(input !== undefined ? { input } : {}),
        ...(output !== undefined ? { output } : {}),
        ...(cache !== undefined ? { cache } : {}),
        ...(cacheCreation !== undefined ? { cacheCreation } : {}),
        source: "auto",
    };
};

const fetchLiteLlmPrices = async (): Promise<Record<string, Record<string, unknown>>> => {
    const res = await fetch(LITELLM_PRICES_URL, { signal: AbortSignal.timeout(30_000) });
    if (!res.ok) throw new Error(`LiteLLM price list fetch failed: ${res.status}`);
    return await res.json() as Record<string, Record<string, unknown>>;
};

const findLiteLlmEntry = (
    all: Record<string, Record<string, unknown>>, model: string
): { key: string; pricing: Partial<ModelPricing> } | null => {
    const candidates = [model, model.toLowerCase()];
    // also try suffix after provider prefix and common variants
    const suffix = model.split("/").pop() || model;
    candidates.push(suffix, suffix.toLowerCase());
    for (const cand of candidates) {
        if (all[cand]) {
            const pricing = mapLiteLlmEntry(all[cand]);
            if (pricing) return { key: cand, pricing };
        }
    }
    const lower = suffix.toLowerCase();
    for (const [key, entry] of Object.entries(all)) {
        if (key.toLowerCase() === lower || key.toLowerCase().endsWith("/" + lower)) {
            const pricing = mapLiteLlmEntry(entry);
            if (pricing) return { key, pricing };
        }
    }
    return null;
};

export class PricingSyncPreviewEndpoint extends OpenAPIRoute {
    schema = {
        tags: ['Admin API'],
        summary: 'Preview auto-sync pricing from LiteLLM price list (manual wins)',
        responses: { ...CommonSuccessfulResponse(), ...CommonErrorResponse },
    };
    async handle(c: Context<HonoCustomType>) {
        const body = await c.req.json().catch(() => ({})) as { models?: string[] };
        const current = sanitizePricingConfig(
            await getJsonSetting<Record<string, ModelPricing>>(c, CONSTANTS.MODEL_PRICING_KEY)
        );
        let models = Array.isArray(body.models) ? body.models.filter((m) => typeof m === "string") : [];
        if (models.length === 0) models = Object.keys(current);
        const all = await fetchLiteLlmPrices();
        const diff = models.map((model) => {
            const found = findLiteLlmEntry(all, model);
            const existing = current[model];
            const manualWins = Boolean(existing && existing.source !== "auto");
            return {
                model,
                matchedKey: found?.key ?? null,
                proposed: found?.pricing ?? null,
                current: existing ?? null,
                action: !found ? "not-found" : manualWins ? "keep-manual" : existing ? "update-auto" : "add-auto",
            };
        });
        return { success: true, data: { source: LITELLM_PRICES_URL, diff } } as CommonResponse;
    }
}

export class PricingSyncApplyEndpoint extends OpenAPIRoute {
    schema = {
        tags: ['Admin API'],
        summary: 'Apply previewed auto-sync pricing (never overwrites manual)',
        responses: { ...CommonSuccessfulResponse(), ...CommonErrorResponse },
    };
    async handle(c: Context<HonoCustomType>) {
        const body = await c.req.json().catch(() => ({})) as {
            entries?: Array<{ model: string; pricing: Partial<ModelPricing> }>;
        };
        const current = sanitizePricingConfig(
            await getJsonSetting<Record<string, ModelPricing>>(c, CONSTANTS.MODEL_PRICING_KEY)
        );
        let applied = 0;
        for (const entry of body.entries || []) {
            if (!entry?.model || !entry.pricing) continue;
            const existing = current[entry.model];
            if (existing && existing.source !== "auto") continue; // manual wins
            const clean = sanitizePricingConfig({ [entry.model]: { ...entry.pricing, source: "auto" } });
            if (clean[entry.model]) { current[entry.model] = clean[entry.model]; applied += 1; }
        }
        await saveSetting(c, CONSTANTS.MODEL_PRICING_KEY, JSON.stringify(current));
        const readBack = sanitizePricingConfig(
            await getJsonSetting<Record<string, ModelPricing>>(c, CONSTANTS.MODEL_PRICING_KEY)
        );
        return { success: true, data: { applied, pricing: readBack } } as CommonResponse;
    }
}
