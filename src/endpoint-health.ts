import { Context } from "hono";
import { endpointCooldownMs, type EndpointHealthState } from "./channel-config";

// Per-endpoint health/cooldown state for multi-endpoint failover.
// Stored in D1 (short-lived transactional state); every operation is
// fail-open: if D1 is unavailable, routing proceeds in configured order.

export const ENDPOINT_HEALTH_SCHEMA = `
CREATE TABLE IF NOT EXISTS endpoint_health (
    channel_key TEXT NOT NULL,
    endpoint_id TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'unknown',
    last_status INTEGER,
    last_error TEXT,
    cooldown_until INTEGER,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (channel_key, endpoint_id)
);`;

const schemaReadyByDb = new WeakMap<object, Promise<void>>();
const ensureSchema = (c: Context<HonoCustomType>): Promise<void> => {
    let ready = schemaReadyByDb.get(c.env.DB);
    if (!ready) {
        ready = c.env.DB.prepare(ENDPOINT_HEALTH_SCHEMA).run()
            .then(() => undefined)
            .catch((error) => { schemaReadyByDb.delete(c.env.DB); throw error; });
        schemaReadyByDb.set(c.env.DB, ready);
    }
    return ready;
};

export type EndpointHealthRow = {
    endpoint_id: string;
    status: "healthy" | "cooling" | "auth_failed" | "unknown";
    last_status: number | null;
    last_error: string | null;
    cooldown_until: string | null; // ISO
    updated_at: string | null; // ISO
};

const rowStatus = (row: any, now: number): EndpointHealthRow["status"] => {
    if (!row) return "unknown";
    if (row.cooldown_until && row.cooldown_until > now) {
        return row.status === "auth_failed" ? "auth_failed" : "cooling";
    }
    return row.status === "healthy" || row.cooldown_until ? "healthy" : "unknown";
};

export const getEndpointHealth = async (
    c: Context<HonoCustomType>,
    channelKey: string,
): Promise<Map<string, EndpointHealthState>> => {
    const map = new Map<string, EndpointHealthState>();
    try {
        await ensureSchema(c);
        const { results } = await c.env.DB.prepare(
            "SELECT endpoint_id, status, cooldown_until FROM endpoint_health WHERE channel_key = ?"
        ).bind(channelKey).all<any>();
        const now = Date.now();
        for (const row of results || []) {
            map.set(row.endpoint_id, {
                status: rowStatus(row, now),
                cooldownUntil: row.cooldown_until ?? null,
            });
        }
    } catch (error) {
        console.warn("Endpoint health read failed (fail-open):", error);
    }
    return map;
};

export const listEndpointHealth = async (
    c: Context<HonoCustomType>,
    channelKey: string,
    endpointIds: string[],
): Promise<EndpointHealthRow[]> => {
    const now = Date.now();
    const byId = new Map<string, any>();
    try {
        await ensureSchema(c);
        const { results } = await c.env.DB.prepare(
            "SELECT * FROM endpoint_health WHERE channel_key = ?"
        ).bind(channelKey).all<any>();
        for (const row of results || []) byId.set(row.endpoint_id, row);
    } catch (error) {
        console.warn("Endpoint health list failed (fail-open):", error);
    }
    return endpointIds.map((id) => {
        const row = byId.get(id);
        return {
            endpoint_id: id,
            status: rowStatus(row, now),
            last_status: row?.last_status ?? null,
            last_error: row?.last_error ?? null,
            cooldown_until: row?.cooldown_until ? new Date(row.cooldown_until).toISOString() : null,
            updated_at: row?.updated_at ? new Date(row.updated_at).toISOString() : null,
        };
    });
};

export const recordEndpointFailure = async (
    c: Context<HonoCustomType>,
    channelKey: string,
    endpointId: string,
    status: number,
    errorSummary: string,
    retryAfterHeader?: string | null,
): Promise<void> => {
    try {
        await ensureSchema(c);
        const now = Date.now();
        const cooldownUntil = now + endpointCooldownMs(status, retryAfterHeader);
        const state = status === 401 || status === 403 ? "auth_failed" : "cooling";
        await c.env.DB.prepare(
            `INSERT INTO endpoint_health (channel_key, endpoint_id, status, last_status, last_error, cooldown_until, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT(channel_key, endpoint_id) DO UPDATE SET
               status = excluded.status, last_status = excluded.last_status,
               last_error = excluded.last_error, cooldown_until = excluded.cooldown_until,
               updated_at = excluded.updated_at`
        ).bind(channelKey, endpointId, state, status || null,
            errorSummary.slice(0, 300), cooldownUntil, now).run();
    } catch (error) {
        console.warn("Endpoint health write failed (fail-open):", error);
    }
};

export const recordEndpointSuccess = async (
    c: Context<HonoCustomType>,
    channelKey: string,
    endpointId: string,
): Promise<void> => {
    try {
        await ensureSchema(c);
        const now = Date.now();
        await c.env.DB.prepare(
            `INSERT INTO endpoint_health (channel_key, endpoint_id, status, last_status, last_error, cooldown_until, updated_at)
             VALUES (?, ?, 'healthy', 200, NULL, NULL, ?)
             ON CONFLICT(channel_key, endpoint_id) DO UPDATE SET
               status = 'healthy', last_status = 200, last_error = NULL,
               cooldown_until = NULL, updated_at = excluded.updated_at`
        ).bind(channelKey, endpointId, now).run();
    } catch (error) {
        console.warn("Endpoint health write failed (fail-open):", error);
    }
};

export const resetEndpointHealth = async (
    c: Context<HonoCustomType>,
    channelKey: string,
    endpointId: string,
): Promise<void> => {
    await ensureSchema(c);
    await c.env.DB.prepare(
        "DELETE FROM endpoint_health WHERE channel_key = ? AND endpoint_id = ?"
    ).bind(channelKey, endpointId).run();
};
