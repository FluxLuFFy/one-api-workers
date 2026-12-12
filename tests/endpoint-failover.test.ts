import { describe, expect, test } from "bun:test";
import {
    endpointCooldownMs,
    normalizeChannelConfig,
    orderEndpointsForAttempt,
    sanitizeChannelConfig,
} from "../src/channel-config";
import { executeWithFallbackChannels } from "../src/providers/shared/upstream-retry";
import { createTestDatabase } from "./helpers/sqlite-d1";

describe("multi-endpoint config", () => {
    test("legacy channel migrates to one endpoint per key", () => {
        const config = normalizeChannelConfig({
            name: "Deep", type: "openai", endpoint: "https://a.example/v1/",
            api_keys: ["k1", "k2"], models: [{ id: "m", name: "m" }],
        } as ChannelConfig);
        expect(config.endpoints).toHaveLength(2);
        expect(config.endpoints[0]).toMatchObject({ endpoint: "https://a.example/v1/", api_key: "k1" });
        expect(config.endpoints[1].api_key).toBe("k2");
        expect(config.endpoint).toBe("https://a.example/v1/");
        expect(config.api_keys).toEqual(["k1", "k2"]);
    });

    test("explicit endpoints win; legacy fields derived from first enabled", () => {
        const config = sanitizeChannelConfig({
            name: "X", type: "openai", endpoint: "https://old.example/",
            endpoints: [
                { id: "one", label: "A", endpoint: "https://a.example/", api_key: "ka", enabled: false },
                { id: "two", label: "B", endpoint: "https://b.example/", api_key: "kb" },
            ],
            models: [{ id: "m", name: "m" }],
        } as ChannelConfig);
        expect(config.endpoints).toHaveLength(2);
        expect(config.endpoint).toBe("https://b.example/");
        expect(config.api_keys).toEqual(["kb"]);
    });

    test("cooldowns: 429 retry-after, 401/403 long, 5xx short", () => {
        expect(endpointCooldownMs(429, "120")).toBe(120_000);
        expect(endpointCooldownMs(429, null)).toBe(60_000);
        expect(endpointCooldownMs(401)).toBe(900_000);
        expect(endpointCooldownMs(403)).toBe(900_000);
        expect(endpointCooldownMs(503)).toBe(30_000);
    });

    test("ordering: healthy first in order, cooling by earliest expiry", () => {
        const eps = [
            { id: "a", endpoint: "https://a/", api_key: "ka" },
            { id: "b", endpoint: "https://b/", api_key: "kb" },
            { id: "c", endpoint: "https://c/", api_key: "kc" },
        ];
        const now = 1_000_000;
        const health = new Map([
            ["a", { status: "cooling" as const, cooldownUntil: now + 5000 }],
            ["c", { status: "auth_failed" as const, cooldownUntil: now + 1000 }],
        ]);
        expect(orderEndpointsForAttempt(eps, health, now).map((e) => e.id))
            .toEqual(["b", "c", "a"]);
        // Expired cooldown is ready again.
        const expired = new Map([["a", { status: "cooling" as const, cooldownUntil: now - 1 }]]);
        expect(orderEndpointsForAttempt(eps, expired, now).map((e) => e.id))
            .toEqual(["a", "b", "c"]);
    });
});

const makeContext = () => {
    const { database } = createTestDatabase() as any;
    const request = new Request("https://api.hosters.club/v1/chat/completions", { method: "POST" });
    return {
        env: { DB: database },
        req: { raw: request, url: request.url },
        executionCtx: { waitUntil: (p: Promise<any>) => { void p.catch(() => {}); } },
        json: (body: any, status = 200) => Response.json(body, { status }),
        text: (body: string, status = 200) => new Response(body, { status }),
    } as any;
};

const channel = (endpoints: any[]) => ({
    key: "test-channel",
    config: normalizeChannelConfig({
        name: "Test", type: "openai", endpoint: endpoints[0].endpoint,
        endpoints, auto_retry: true, auto_rotate: true,
        models: [{ id: "upstream-m", name: "m" }],
    } as ChannelConfig),
    mapping: { id: "upstream-m", name: "m", enabled: true },
});

const run = async (c: any, ch: any, body: any = { model: "m", messages: [{ role: "user", content: "hi" }] }) => {
    const tracking = { retryCount: 0 };
    const response = await executeWithFallbackChannels(
        c, [ch], ch, body, async () => {}, () => {}, tracking, () => {});
    return { response, tracking };
};

describe("endpoint failover execution", () => {
    test("401 on first endpoint switches to second, keys paired per endpoint", async () => {
        const seen: Array<{ url: string; auth: string | null }> = [];
        const originalFetch = globalThis.fetch;
        globalThis.fetch = (async (input: any) => {
            const req = input as Request;
            seen.push({ url: req.url, auth: req.headers.get("authorization") });
            if (req.url.includes("a.example")) {
                return Response.json({ error: { message: "bad key" } }, { status: 401 });
            }
            return Response.json({ id: "ok", choices: [], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } });
        }) as any;
        try {
            const ch = channel([
                { id: "a", endpoint: "https://a.example/v1/", api_key: "key-a" },
                { id: "b", endpoint: "https://b.example/v1/", api_key: "key-b" },
            ]);
            const { response } = await run(makeContext(), ch);
            expect(response.status).toBe(200);
            expect(seen).toHaveLength(2);
            expect(seen[0].auth).toBe("Bearer key-a");
            expect(seen[1].url).toContain("b.example");
            expect(seen[1].auth).toBe("Bearer key-b");
        } finally { globalThis.fetch = originalFetch; }
    });

    test("429 then 403 then success walks the whole list", async () => {
        const originalFetch = globalThis.fetch;
        globalThis.fetch = (async (input: any) => {
            const url = (input as Request).url;
            if (url.includes("a.example")) return Response.json({ error: {} }, { status: 429, headers: { "retry-after": "30" } });
            if (url.includes("b.example")) return Response.json({ error: {} }, { status: 403 });
            return Response.json({ id: "ok", choices: [], usage: { total_tokens: 1 } });
        }) as any;
        try {
            const ch = channel([
                { id: "a", endpoint: "https://a.example/v1/", api_key: "ka" },
                { id: "b", endpoint: "https://b.example/v1/", api_key: "kb" },
                { id: "c", endpoint: "https://c.example/v1/", api_key: "kc" },
            ]);
            const { response, tracking } = await run(makeContext(), ch);
            expect(response.status).toBe(200);
            expect(tracking.retryCount).toBe(2);
        } finally { globalThis.fetch = originalFetch; }
    });

    test("all endpoints down returns last upstream error, fallback flagged", async () => {
        const originalFetch = globalThis.fetch;
        globalThis.fetch = (async () =>
            Response.json({ error: { message: "rate limited" } }, { status: 429 })) as any;
        try {
            const ch = channel([
                { id: "a", endpoint: "https://a.example/v1/", api_key: "ka" },
                { id: "b", endpoint: "https://b.example/v1/", api_key: "kb" },
            ]);
            const { response } = await run(makeContext(), ch);
            expect(response.status).toBe(429);
            const body = await response.json() as any;
            expect(body.error.message).toBe("rate limited");
        } finally { globalThis.fetch = originalFetch; }
    });

    test("cooling endpoint is skipped on the next request", async () => {
        const c = makeContext();
        const originalFetch = globalThis.fetch;
        const hits: string[] = [];
        globalThis.fetch = (async (input: any) => {
            const url = (input as Request).url;
            hits.push(url);
            if (url.includes("a.example")) return Response.json({ error: {} }, { status: 401 });
            return Response.json({ id: "ok", choices: [], usage: { total_tokens: 1 } });
        }) as any;
        try {
            const ch = channel([
                { id: "a", endpoint: "https://a.example/v1/", api_key: "ka" },
                { id: "b", endpoint: "https://b.example/v1/", api_key: "kb" },
            ]);
            await run(c, ch);
            hits.length = 0;
            const { response } = await run(c, ch);
            expect(response.status).toBe(200);
            expect(hits).toHaveLength(1);
            expect(hits[0]).toContain("b.example");
        } finally { globalThis.fetch = originalFetch; }
    });

    test("streaming fails over before first byte only", async () => {
        const originalFetch = globalThis.fetch;
        globalThis.fetch = (async (input: any) => {
            const url = (input as Request).url;
            if (url.includes("a.example")) return Response.json({ error: {} }, { status: 429 });
            return new Response("data: {\"id\":\"x\",\"choices\":[]}\n\ndata: [DONE]\n\n", {
                status: 200, headers: { "content-type": "text/event-stream" },
            });
        }) as any;
        try {
            const ch = channel([
                { id: "a", endpoint: "https://a.example/v1/", api_key: "ka" },
                { id: "b", endpoint: "https://b.example/v1/", api_key: "kb" },
            ]);
            const { response } = await run(makeContext(), ch,
                { model: "m", stream: true, messages: [{ role: "user", content: "hi" }] });
            expect(response.status).toBe(200);
            expect(await response.text()).toContain("[DONE]");
        } finally { globalThis.fetch = originalFetch; }
    });
});
