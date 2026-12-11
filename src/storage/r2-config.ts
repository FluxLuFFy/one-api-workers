import { Context } from "hono";

/**
 * Hybrid storage adaptation (2026-12-11, for Nihal's Cloudflare account):
 * - R2 bucket (binding CONFIG_R2) holds all configuration data:
 *   channel configs (incl. per-channel model pricing), API token configs
 *   (name / channel scope / total quota), and settings (incl. global model
 *   pricing, billing config, system config). One JSON object per row:
 *     config/channels/<key>.json
 *     config/tokens/<key>.json
 *     config/settings/<key>.json
 *   Each object stores { key, value, created_at, updated_at } where `value`
 *   is the same JSON string the D1 schema used, so callers are unchanged.
 * - D1 (binding DB) is kept only for data that needs atomic increments or
 *   short-lived transactional state: per-token usage counters
 *   (api_token_usage) and admin sessions / login challenges / rate limits.
 *   Usage increments stay atomic conditional UPDATEs in D1, so concurrent
 *   requests cannot race the quota the way a pure-R2 counter would.
 */

export type StoredConfigRow = {
    key: string;
    value: string;
    created_at: string;
    updated_at: string;
};

const CHANNEL_PREFIX = "config/channels/";
const TOKEN_PREFIX = "config/tokens/";
const SETTING_PREFIX = "config/settings/";

const nowTimestamp = (): string =>
    new Date().toISOString().replace("T", " ").slice(0, 19);

const objectKey = (prefix: string, key: string): string =>
    `${prefix}${encodeURIComponent(key)}.json`;

const parseRow = (text: string, objectName = ""): StoredConfigRow | null => {
    try {
        const row = JSON.parse(text) as StoredConfigRow;
        if (typeof row?.key !== "string" || typeof row?.value !== "string") {
            console.error(`Corrupt config row (bad shape): ${objectName}`);
            return null;
        }
        return {
            ...row,
            created_at: typeof row.created_at === "string" ? row.created_at : "",
            updated_at: typeof row.updated_at === "string" ? row.updated_at : "",
        };
    } catch {
        console.error(`Corrupt config row (bad JSON): ${objectName}`);
        return null;
    }
};

const getRow = async (
    c: Context<HonoCustomType>,
    prefix: string,
    key: string
): Promise<StoredConfigRow | null> => {
    const object = await c.env.CONFIG_R2.get(objectKey(prefix, key));
    if (!object) {
        return null;
    }
    return parseRow(await object.text(), objectKey(prefix, key));
};

const putRow = async (
    c: Context<HonoCustomType>,
    prefix: string,
    key: string,
    value: string
): Promise<StoredConfigRow> => {
    const existing = await getRow(c, prefix, key);
    const timestamp = nowTimestamp();
    const row: StoredConfigRow = {
        key,
        value,
        created_at: existing?.created_at || timestamp,
        updated_at: timestamp,
    };
    await c.env.CONFIG_R2.put(objectKey(prefix, key), JSON.stringify(row), {
        httpMetadata: { contentType: "application/json" },
    });
    return row;
};

const deleteRow = async (
    c: Context<HonoCustomType>,
    prefix: string,
    key: string
): Promise<void> => {
    await c.env.CONFIG_R2.delete(objectKey(prefix, key));
};

const listRows = async (
    c: Context<HonoCustomType>,
    prefix: string
): Promise<StoredConfigRow[]> => {
    const keys: string[] = [];
    let cursor: string | undefined;
    do {
        const page = await c.env.CONFIG_R2.list({ prefix, cursor });
        for (const object of page.objects) {
            keys.push(object.key);
        }
        cursor = page.truncated ? page.cursor : undefined;
    } while (cursor);

    const rows = await Promise.all(keys.map(async (key) => {
        const object = await c.env.CONFIG_R2.get(key);
        return object ? parseRow(await object.text(), key) : null;
    }));
    return rows.filter((row): row is StoredConfigRow => row !== null);
};

// ---- Settings (global pricing, billing, system config, db version) ----

export const getSettingFromR2 = async (
    c: Context<HonoCustomType>,
    key: string
): Promise<string | null> => {
    const row = await getRow(c, SETTING_PREFIX, key);
    return row ? row.value : null;
};

export const saveSettingToR2 = async (
    c: Context<HonoCustomType>,
    key: string,
    value: string
): Promise<void> => {
    await putRow(c, SETTING_PREFIX, key, value);
};

// ---- Channel configs ----

export const listChannelRows = async (
    c: Context<HonoCustomType>
): Promise<ChannelConfigRow[]> => listRows(c, CHANNEL_PREFIX);

export const getChannelRows = async (
    c: Context<HonoCustomType>,
    keys: string[]
): Promise<ChannelConfigRow[]> => {
    const rows = await Promise.all(keys.map((key) => getRow(c, CHANNEL_PREFIX, key)));
    return rows.filter((row): row is StoredConfigRow => row !== null);
};

export const channelExists = async (
    c: Context<HonoCustomType>,
    key: string
): Promise<boolean> => {
    const head = await c.env.CONFIG_R2.head(objectKey(CHANNEL_PREFIX, key));
    return head !== null;
};

export const putChannelRow = async (
    c: Context<HonoCustomType>,
    key: string,
    value: string
): Promise<void> => {
    await putRow(c, CHANNEL_PREFIX, key, value);
};

export const deleteChannelRow = async (
    c: Context<HonoCustomType>,
    key: string
): Promise<void> => {
    await deleteRow(c, CHANNEL_PREFIX, key);
};

// ---- API token configs (usage counter lives in D1, see below) ----

export const getTokenRow = async (
    c: Context<HonoCustomType>,
    key: string
): Promise<StoredConfigRow | null> => getRow(c, TOKEN_PREFIX, key);

export const listTokenRows = async (
    c: Context<HonoCustomType>
): Promise<StoredConfigRow[]> => listRows(c, TOKEN_PREFIX);

export const putTokenRow = async (
    c: Context<HonoCustomType>,
    key: string,
    value: string
): Promise<void> => {
    await putRow(c, TOKEN_PREFIX, key, value);
    // Make sure a usage counter row exists so atomic increments can land.
    await c.env.DB.prepare(
        `INSERT OR IGNORE INTO api_token_usage (key, usage) VALUES (?, 0)`
    ).bind(key).run();
};

export const deleteTokenRow = async (
    c: Context<HonoCustomType>,
    key: string
): Promise<void> => {
    await deleteRow(c, TOKEN_PREFIX, key);
    await c.env.DB.prepare(
        `DELETE FROM api_token_usage WHERE key = ?`
    ).bind(key).run();
};

// ---- Usage counters (D1, atomic) ----

export const getTokenUsage = async (
    c: Context<HonoCustomType>,
    key: string
): Promise<number> => {
    const usage = await c.env.DB.prepare(
        `SELECT usage FROM api_token_usage WHERE key = ?`
    ).bind(key).first<number>("usage");
    return usage || 0;
};

export const listTokenUsage = async (
    c: Context<HonoCustomType>
): Promise<Map<string, number>> => {
    const result = await c.env.DB.prepare(
        `SELECT key, usage FROM api_token_usage`
    ).all<{ key: string; usage: number }>();
    return new Map((result.results || []).map((row) => [row.key, row.usage || 0]));
};

export const resetTokenUsage = async (
    c: Context<HonoCustomType>,
    key: string
): Promise<void> => {
    await c.env.DB.prepare(
        `INSERT INTO api_token_usage (key, usage) VALUES (?, 0)
         ON CONFLICT(key) DO UPDATE SET usage = 0, updated_at = datetime('now')`
    ).bind(key).run();
};
