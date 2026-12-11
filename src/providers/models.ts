import { Context } from "hono";
import { OpenAPIRoute } from "chanfana";
import { z } from "zod";
import { getApiKeyFromHeaders, fetchTokenData, fetchChannelsForToken } from "./shared/auth";
import { getChannelModels, getJsonSetting } from "../utils";
import { normalizeChannelConfig } from "../channel-config";
import { TokenUtils } from "../admin/token_utils";
import { CONSTANTS } from "../constants";


export async function listModelsForToken(
    c: Context<HonoCustomType>,
    tokenInfo: NonNullable<Awaited<ReturnType<typeof fetchTokenData>>>,
) {
    const channelsResult = await fetchChannelsForToken(c, tokenInfo.tokenData);
    if (!channelsResult || !channelsResult.results || channelsResult.results.length === 0) {
        return [];
    }
    const modelsSet = new Set<string>();
    const hasRemainingQuota = TokenUtils.hasRemainingQuota(tokenInfo.tokenData.total_quota, tokenInfo.usage);
    const globalPricing = hasRemainingQuota
        ? null
        : await getJsonSetting<Record<string, ModelPricing>>(c, CONSTANTS.MODEL_PRICING_KEY);
    for (const row of channelsResult.results) {
        let config: ChannelConfig;
        try {
            config = normalizeChannelConfig(JSON.parse(row.value) as ChannelConfig);
        } catch (error) {
            console.error(`Invalid channel config for key: ${row.key}`, error);
            continue;
        }
        if (!config.enabled) continue;
        for (const model of getChannelModels(config)) {
            if (!hasRemainingQuota && await TokenUtils.modelRequiresPaidQuota(c, model.name, config, globalPricing)) {
                continue;
            }
            modelsSet.add(model.name);
        }
    }
    return Array.from(modelsSet).sort().map((modelId) => ({
        id: modelId,
        object: "model" as const,
        created: 1700000000,
        owned_by: "system",
    }));
}

export class ModelsEndpoint extends OpenAPIRoute {
    schema = {
        tags: ['OpenAI Proxy'],
        summary: 'List available models',
        request: {
            headers: z.object({
                'Authorization': z.string().optional().describe("Token for authentication (OpenAI format)"),
                'x-api-key': z.string().optional().describe("API key for authentication (Claude format)"),
            }),
        },
        responses: {
            200: {
                description: 'List of available models',
                content: {
                    'application/json': {
                        schema: z.object({
                            object: z.string(),
                            data: z.array(z.object({
                                id: z.string(),
                                object: z.string(),
                                created: z.number(),
                                owned_by: z.string(),
                            })),
                        }),
                    },
                },
            },
        },
    };

    async handle(c: Context<HonoCustomType>) {
        const apiKey = getApiKeyFromHeaders(c);
        if (!apiKey) {
            return c.json(
                { error: { message: "Authorization header or x-api-key not found", type: "invalid_request_error", code: "missing_api_key" } },
                401
            );
        }

        const tokenInfo = await fetchTokenData(c, apiKey);
        if (!tokenInfo) {
            return c.json(
                { error: { message: "Invalid API key", type: "invalid_request_error", code: "invalid_api_key" } },
                401
            );
        }
        return c.json({
            object: "list",
            data: await listModelsForToken(c, tokenInfo),
        });
    }
}
