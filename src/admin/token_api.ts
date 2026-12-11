import { Context } from "hono"
import { OpenAPIRoute } from 'chanfana';
import { z } from 'zod';

import { CommonErrorResponse, CommonSuccessfulResponse } from "../model";
import { TokenUtils } from "./token_utils";
import {
    channelExists,
    deleteTokenRow,
    getTokenRow,
    listTokenRows,
    listTokenUsage,
    putTokenRow,
    resetTokenUsage,
} from "../storage/r2-config";

// Token 列表 API
export class TokenListEndpoint extends OpenAPIRoute {
    schema = {
        tags: ['Admin API'],
        summary: 'Get all tokens',
        responses: {
            ...CommonSuccessfulResponse(z.array(z.object({
                key: z.string(),
                value: z.string(),
                usage: z.number().int(),
                created_at: z.string(),
                updated_at: z.string(),
            }))),
            ...CommonErrorResponse,
        },
    };

    async handle(c: Context<HonoCustomType>) {
        // Token configs live in R2; usage counters live in D1.
        const [rows, usageByKey] = await Promise.all([
            listTokenRows(c),
            listTokenUsage(c),
        ]);
        const data: ApiTokenRow[] = rows
            .map((row) => ({ ...row, usage: usageByKey.get(row.key) || 0 }))
            .sort((a, b) => (b.created_at || "").localeCompare(a.created_at || ""));

        return {
            success: true,
            data
        } as CommonResponse;
    }
}

// Token 创建/更新 API (Upsert)
export class TokenUpsertEndpoint extends OpenAPIRoute {
    schema = {
        tags: ['Admin API'],
        summary: 'Create or update a token',
        request: {
            params: z.object({
                key: z.string().describe('Token key'),
            }),
            body: {
                content: {
                    'application/json': {
                        schema: z.object({
                            name: z.string().describe('Token name'),
                            channel_keys: z.array(z.string()).describe('Channel keys to bind (empty array means access to all channels)'),
                            total_quota: z.union([z.literal(-1), z.number().int().nonnegative()])
                                .describe('Total quota amount in raw billing units, -1 means unlimited'),
                        }),
                    },
                },
            },
        },
        responses: {
            ...CommonSuccessfulResponse(z.boolean()),
            ...CommonErrorResponse,
        },
    };

    async handle(c: Context<HonoCustomType>) {
        let body: ApiTokenData;
        try {
            body = await c.req.json<ApiTokenData>();
        } catch {
            return c.text('Invalid JSON body', 400);
        }
        // Enforce schema: omitted channel_keys must not silently mean
        // "all channels", and -0.6 must not round to unlimited (-1).
        if (!body || typeof body !== 'object'
            || typeof body.name !== 'string'
            || !Array.isArray(body.channel_keys)
            || !body.channel_keys.every((entry) => typeof entry === 'string')
            || !(body.total_quota === -1
                || (typeof body.total_quota === 'number'
                    && Number.isInteger(body.total_quota)
                    && body.total_quota >= 0))) {
            return c.text('Invalid token config: name (string), channel_keys (string[]), total_quota (-1 or nonnegative integer) required', 400);
        }
        const num = (v: unknown) => typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : undefined;
        const strList = (v: unknown) => Array.isArray(v) && v.every((x) => typeof x === 'string') && v.length ? v : undefined;
        const normalizedBody: ApiTokenData = {
            name: body.name,
            channel_keys: body.channel_keys,
            total_quota: body.total_quota,
            rate_limit_rpm: num(body.rate_limit_rpm),
            rate_limit_tpm: num(body.rate_limit_tpm),
            budget_daily_usd: num(body.budget_daily_usd),
            budget_monthly_usd: num(body.budget_monthly_usd),
            alert_webhook_url: typeof body.alert_webhook_url === 'string' && /^https:\/\//.test(body.alert_webhook_url) ? body.alert_webhook_url : undefined,
            cache_enabled: body.cache_enabled === true ? true : undefined,
            max_output_tokens: num(body.max_output_tokens),
            allowed_models: strList(body.allowed_models),
            blocked_models: strList(body.blocked_models),
        };
        const { key } = c.req.param();

        // Validate channels exist in R2 (if channel_keys is not empty)
        if (normalizedBody.channel_keys && normalizedBody.channel_keys.length > 0) {
            const existence = await Promise.all(
                normalizedBody.channel_keys.map(async (channelKey) => ({
                    channelKey,
                    exists: await channelExists(c, channelKey),
                }))
            );
            const missingKeys = existence
                .filter((entry) => !entry.exists)
                .map((entry) => entry.channelKey);
            if (missingKeys.length > 0) {
                return c.text(`Channels not found: ${missingKeys.join(', ')}`, 400);
            }
        }

        // Token config goes to R2; putTokenRow also ensures the D1 usage row.
        try {
            await putTokenRow(c, key, JSON.stringify(normalizedBody));
        } catch (error) {
            console.error('Failed to upsert token:', error);
            return c.text('Failed to upsert token', 500);
        }

        return {
            success: true,
            data: true
        } as CommonResponse;
    }
}

// Token 重置额度 API
export class TokenResetUsageEndpoint extends OpenAPIRoute {
    schema = {
        tags: ['Admin API'],
        summary: 'Reset token usage to zero',
        request: {
            params: z.object({
                key: z.string().describe('Token key'),
            }),
        },
        responses: {
            ...CommonSuccessfulResponse(z.boolean()),
            ...CommonErrorResponse,
        },
    };

    async handle(c: Context<HonoCustomType>) {
        const { key } = c.req.param();

        if (!await getTokenRow(c, key)) {
            return c.text('Token not found', 404);
        }
        await resetTokenUsage(c, key);

        return {
            success: true,
            data: true
        } as CommonResponse;
    }
}

// Token 删除 API
export class TokenDeleteEndpoint extends OpenAPIRoute {
    schema = {
        tags: ['Admin API'],
        summary: 'Delete token',
        request: {
            params: z.object({
                key: z.string().describe('Token key'),
            }),
        },
        responses: {
            ...CommonSuccessfulResponse(z.boolean()),
            ...CommonErrorResponse,
        },
    };

    async handle(c: Context<HonoCustomType>) {
        const { key } = c.req.param();

        if (!await getTokenRow(c, key)) {
            return c.text('Token not found', 404);
        }
        await deleteTokenRow(c, key);

        return {
            success: true,
            data: true
        } as CommonResponse;
    }
}
