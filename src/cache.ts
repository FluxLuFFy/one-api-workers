import { Context } from "hono";

/** Exact-match response cache in D1 (opt-in per token or global). */
let ready: Promise<void> | null = null;
const ensure = async (c: Context<HonoCustomType>) => {
    if (!ready) {
        ready = c.env.DB.prepare(`CREATE TABLE IF NOT EXISTS response_cache (
            cache_key TEXT PRIMARY KEY, body TEXT NOT NULL,
            content_type TEXT NOT NULL DEFAULT 'application/json',
            model TEXT NOT NULL DEFAULT '', hits INTEGER NOT NULL DEFAULT 0,
            created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL)`)
            .run().then(() => undefined).catch((e) => { ready = null; throw e; });
    }
    await ready;
};

export const responseCacheKey = async (parts: string): Promise<string> => {
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(parts));
    return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("");
};

export const getCachedResponse = async (c: Context<HonoCustomType>, key: string) => {
    await ensure(c);
    const row = await c.env.DB.prepare(
        `SELECT body, content_type FROM response_cache WHERE cache_key = ? AND expires_at > ?`
    ).bind(key, Date.now()).first<{ body: string; content_type: string }>();
    if (!row) return null;
    await c.env.DB.prepare(`UPDATE response_cache SET hits = hits + 1 WHERE cache_key = ?`).bind(key).run().catch(() => {});
    return row;
};

export const putCachedResponse = async (
    c: Context<HonoCustomType>, key: string, body: string, contentType: string, model: string, ttlSeconds: number
) => {
    if (body.length > 262_144) return;
    await ensure(c);
    const now = Date.now();
    await c.env.DB.prepare(
        `INSERT INTO response_cache (cache_key, body, content_type, model, hits, created_at, expires_at)
         VALUES (?, ?, ?, ?, 0, ?, ?)
         ON CONFLICT(cache_key) DO UPDATE SET body=excluded.body, expires_at=excluded.expires_at`
    ).bind(key, body, contentType, model, now, now + ttlSeconds * 1000).run();
    if (Math.random() < 0.02) {
        await c.env.DB.prepare(`DELETE FROM response_cache WHERE expires_at <= ?`).bind(now).run().catch(() => {});
    }
};
