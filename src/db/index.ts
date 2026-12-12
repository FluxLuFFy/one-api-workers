import { Context } from "hono";
import { CONSTANTS } from "../constants";
import { getSetting, saveSetting } from "../utils";
import { sanitizeChannelConfig } from "../channel-config";
import { listChannelRows, putChannelRow } from "../storage/r2-config";
import { REQUEST_LOGS_SCHEMA } from "../analytics/usage-logger";
import { ENDPOINT_HEALTH_SCHEMA } from "../endpoint-health";

/**
 * Hybrid storage (2026-12-11): configuration data (channels, token configs,
 * settings/pricing) lives in R2 — see src/storage/r2-config.ts. D1 keeps only
 * the tables that need atomic increments or transactional short-lived state:
 * per-token usage counters and admin sessions / login challenges / rate
 * limits. This is a fresh deployment, so the upstream legacy D1 migrations
 * (api_token precision migration, channel_config/settings tables) are gone.
 */
const DB_INIT_QUERIES = `
${REQUEST_LOGS_SCHEMA}
${ENDPOINT_HEALTH_SCHEMA}
CREATE TABLE IF NOT EXISTS api_token_usage (
    key TEXT PRIMARY KEY,
    usage INTEGER DEFAULT 0,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS admin_login_challenge (
    id TEXT PRIMARY KEY,
    code_hash TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    attempts INTEGER DEFAULT 0,
    max_attempts INTEGER DEFAULT 5,
    request_ip TEXT DEFAULT '',
    request_country TEXT DEFAULT '',
    request_region TEXT DEFAULT '',
    request_city TEXT DEFAULT '',
    request_colo TEXT DEFAULT '',
    request_timezone TEXT DEFAULT '',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS admin_session (
    token_hash TEXT PRIMARY KEY,
    expires_at TEXT NOT NULL,
    last_used_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS admin_rate_limit (
    bucket_key TEXT PRIMARY KEY,
    category TEXT NOT NULL,
    bucket_id TEXT NOT NULL,
    window_started_at TEXT NOT NULL,
    attempts INTEGER DEFAULT 0,
    blocked_until TEXT,
    last_event_at TEXT NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_admin_login_challenge_expires_at
    ON admin_login_challenge (expires_at);
CREATE INDEX IF NOT EXISTS idx_admin_session_expires_at
    ON admin_session (expires_at);
CREATE INDEX IF NOT EXISTS idx_admin_rate_limit_category_bucket
    ON admin_rate_limit (category, bucket_id);
CREATE INDEX IF NOT EXISTS idx_admin_rate_limit_blocked_until
    ON admin_rate_limit (blocked_until);
`

let dbReadyPromise: Promise<void> | null = null;

const getInitQuery = () => DB_INIT_QUERIES.replace(/[\r\n]/g, "")
    .split(";")
    .map((query) => query.trim())
    .filter(Boolean)
    .join(";\n");

const initializeSchema = async (c: Context<HonoCustomType>) => {
    await c.env.DB.exec(getInitQuery());
};

const dbOperations = {
    initialize: async (c: Context<HonoCustomType>) => {
        await initializeSchema(c);
    },
    migrate: async (c: Context<HonoCustomType>) => {
        await initializeSchema(c);

        const version = await getSetting(c, CONSTANTS.DB_VERSION_KEY);
        if (version === CONSTANTS.DB_VERSION) {
            return;
        }

        // Channel configs live in R2; re-sanitize them in place on upgrade.
        const channels = await listChannelRows(c);
        for (const row of channels) {
            const config = (() => {
                try {
                    return JSON.parse(row.value) as ChannelConfig;
                } catch {
                    return null;
                }
            })();

            if (!config) {
                continue;
            }

            const sanitizedConfig = sanitizeChannelConfig(config);
            await putChannelRow(c, row.key, JSON.stringify(sanitizedConfig));
        }

        await saveSetting(c, CONSTANTS.DB_VERSION_KEY, CONSTANTS.DB_VERSION);
    },
    ensureReady: async (c: Context<HonoCustomType>) => {
        if (!dbReadyPromise) {
            dbReadyPromise = (async () => {
                await dbOperations.migrate(c);
            })().catch((error) => {
                dbReadyPromise = null;
                throw error;
            });
        }

        await dbReadyPromise;
    },
    getVersion: async (c: Context<HonoCustomType>): Promise<string | null> => {
        return await getSetting(c, CONSTANTS.DB_VERSION_KEY);
    }
}

export default dbOperations;
