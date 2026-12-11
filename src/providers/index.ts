import { Context, Hono } from "hono"
import { contentJson, fromHono, OpenAPIRoute } from 'chanfana';
import { z } from "zod";

import db from "../db"
import { resolveRouteId } from "./shared/route-policy"
import { resolveChannel } from "./shared/channel-resolver"
import { executeWithFallbackChannels } from "./shared/upstream-retry"
import { ModelsEndpoint } from "./models"
import { getCachedResponse, putCachedResponse, responseCacheKey } from "../cache"
import { apiRootHandler, apiNotFoundHandler } from "./root"

export const api = fromHono(new Hono<HonoCustomType>())

api.use("/v1", async (c, next) => {
    await db.ensureReady(c);
    await next();
});
api.use("/v1/*", async (c, next) => {
    await db.ensureReady(c);
    await next();
});

class UnifiedProxyEndpoint extends OpenAPIRoute {
    schema = {
        tags: ['OpenAI Proxy'],
        request: {
            headers: z.object({
                'Authorization': z.string().optional().describe("Token for authentication (OpenAI format)"),
                'x-api-key': z.string().optional().describe("API key for authentication (Claude format)"),
            }),
            body: contentJson(z.any()),
        },
        responses: {
            200: {
                description: 'Successful response',
            },
        },
    };

    async handle(c: Context<HonoCustomType>) {
        const routeId = resolveRouteId(c.req.path)
        if (!routeId) {
            return apiNotFoundHandler(c)
        }

        const result = await resolveChannel(c, routeId)
        if (result instanceof Response) return result

        const { channels, initialChannel, requestBody, saveUsage, logFailure, trackingState, setActiveChannel } = result

        // Exact response cache (opt-in): non-streaming JSON only.
        const cacheable = result.cacheEnabled && requestBody.stream !== true
            && ["chat-completions", "responses", "messages", "embeddings"].includes(routeId);
        let cacheKey = "";
        if (cacheable) {
            cacheKey = await responseCacheKey(
                `${result.tokenHash}:${routeId}:${JSON.stringify(requestBody)}`);
            const hit = await getCachedResponse(c, cacheKey).catch(() => null);
            if (hit) {
                result.logCacheHit();
                return new Response(hit.body, {
                    headers: { "Content-Type": hit.content_type, "x-one-api-cache": "hit" },
                });
            }
        }

        const response = await executeWithFallbackChannels(
            c,
            channels,
            initialChannel,
            requestBody,
            saveUsage,
            logFailure,
            trackingState,
            setActiveChannel,
        )
        if (cacheable && response.ok
            && (response.headers.get("content-type") || "").includes("application/json")) {
            const bodyText = await response.clone().text().catch(() => "");
            if (bodyText) {
                try {
                    c.executionCtx.waitUntil(putCachedResponse(
                        c, cacheKey, bodyText, "application/json",
                        String(requestBody.model || ""), result.cacheTtlSeconds).catch(() => {}));
                } catch { /* tests */ }
            }
            const headers = new Headers(response.headers);
            headers.set("x-one-api-cache", "miss");
            return new Response(response.body, { status: response.status, headers });
        }
        return response
    }
}

api.post("/v1/chat/completions", UnifiedProxyEndpoint)
api.post("/v1/messages", UnifiedProxyEndpoint)
api.post("/v1/responses", UnifiedProxyEndpoint)
api.post("/v1/audio/speech", UnifiedProxyEndpoint)
api.post("/v1/embeddings", UnifiedProxyEndpoint)
api.post("/v1/images/generations", UnifiedProxyEndpoint)
api.get("/v1/models", ModelsEndpoint)

api.get("/v1", apiRootHandler)
api.get("/v1/", apiRootHandler)
api.all("/v1/*", apiNotFoundHandler)
