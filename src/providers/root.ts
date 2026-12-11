import { Context } from "hono";
import { CONSTANTS } from "../constants";
import { getApiKeyFromHeaders, fetchTokenData } from "./shared/auth";
import { listModelsForToken } from "./models";

const ENDPOINTS = {
    "/v1/models": "GET",
    "/v1/chat/completions": "POST",
    "/v1/responses": "POST",
    "/v1/messages": "POST",
    "/v1/audio/speech": "POST", "/v1/embeddings": "POST", "/v1/images/generations": "POST",
} as const;

export async function apiRootHandler(c: Context<HonoCustomType>) {
    const base = {
        object: "api",
        message: "One API gateway is running",
        version: CONSTANTS.VERSION,
        endpoints: ENDPOINTS,
    };

    const apiKey = getApiKeyFromHeaders(c);
    if (!apiKey) {
        return c.json(base);
    }

    const tokenInfo = await fetchTokenData(c, apiKey);
    if (!tokenInfo) {
        return c.json(
            {
                error: {
                    message: "Invalid API key",
                    type: "invalid_request_error",
                    code: "invalid_api_key",
                },
            },
            401,
        );
    }

    return c.json({
        ...base,
        models: await listModelsForToken(c, tokenInfo),
    });
}

export function apiNotFoundHandler(c: Context<HonoCustomType>) {
    return c.json(
        {
            error: {
                message: `Unknown endpoint: ${c.req.method} ${c.req.path}`,
                type: "invalid_request_error",
                code: "unknown_endpoint",
            },
        },
        404,
    );
}
