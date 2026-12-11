import { Context } from "hono";
import { BILLING_RAW_SCALE } from "./billing";
import { ensureRequestLogsTable } from "./analytics/usage-logger";

/** D1-backed RPM/TPM minute buckets + daily/monthly budget caps + alerts. */
let ready: Promise<void> | null = null;
const ensureTables = async (c: Context<HonoCustomType>) => {
    if (!ready) {
        ready = (async () => {
            await c.env.DB.prepare(`CREATE TABLE IF NOT EXISTS rate_buckets (
                bucket_key TEXT NOT NULL, minute INTEGER NOT NULL,
                requests INTEGER NOT NULL DEFAULT 0, tokens INTEGER NOT NULL DEFAULT 0,
                PRIMARY KEY (bucket_key, minute))`).run();
            await c.env.DB.prepare(`CREATE TABLE IF NOT EXISTS budget_alerts (
                alert_key TEXT PRIMARY KEY, sent_at INTEGER NOT NULL)`).run();
        })().catch((e) => { ready = null; throw e; });
    }
    await ready;
};

export type LimitVerdict = { ok: true } | { ok: false; status: number; code: string; message: string; retryAfter?: number };

const minuteNow = () => Math.floor(Date.now() / 60000);

export const checkRateLimits = async (
    c: Context<HonoCustomType>, tokenHash: string, model: string,
    tokenData: ApiTokenData, estimatedPromptTokens: number
): Promise<LimitVerdict> => {
    const rpm = tokenData.rate_limit_rpm || 0;
    const tpm = tokenData.rate_limit_tpm || 0;
    if (!rpm && !tpm) return { ok: true };
    await ensureTables(c);
    const minute = minuteNow();
    const retryAfter = 60 - Math.floor((Date.now() % 60000) / 1000);
    for (const key of [`tok:${tokenHash}`, `tok:${tokenHash}:model:${model.toLowerCase()}`]) {
        // Atomic increment-then-check for RPM on the token bucket only;
        // model bucket records for visibility, limit applies per token.
        if (key.includes(":model:")) continue;
        const row = await c.env.DB.prepare(
            `INSERT INTO rate_buckets (bucket_key, minute, requests, tokens) VALUES (?, ?, 1, ?)
             ON CONFLICT(bucket_key, minute) DO UPDATE SET requests = requests + 1, tokens = tokens + excluded.tokens
             RETURNING requests, tokens`
        ).bind(key, minute, Math.max(0, estimatedPromptTokens)).first<{ requests: number; tokens: number }>();
        if (rpm && row && row.requests > rpm) {
            return { ok: false, status: 429, code: "rate_limit_rpm", message: `Rate limit exceeded: ${rpm} requests/minute`, retryAfter };
        }
        if (tpm && row && row.tokens > tpm) {
            return { ok: false, status: 429, code: "rate_limit_tpm", message: `Rate limit exceeded: ${tpm} tokens/minute`, retryAfter };
        }
    }
    if (Math.random() < 0.01) {
        await c.env.DB.prepare(`DELETE FROM rate_buckets WHERE minute < ?`).bind(minute - 120).run().catch(() => {});
    }
    return { ok: true };
};

const spentRawSince = async (c: Context<HonoCustomType>, tokenHash: string, sinceMs: number): Promise<number> => {
    await ensureRequestLogsTable(c);
    const row = await c.env.DB.prepare(
        `SELECT COALESCE(SUM(total_cost),0) AS spent FROM request_logs WHERE token_hash = ? AND ts >= ? AND success = 1`
    ).bind(tokenHash, sinceMs).first<{ spent: number }>();
    return row?.spent || 0;
};

export const checkBudgets = async (
    c: Context<HonoCustomType>, tokenHash: string, tokenData: ApiTokenData
): Promise<LimitVerdict> => {
    const now = new Date();
    const checks: Array<[number | undefined, number, string]> = [
        [tokenData.budget_daily_usd, Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()), "daily"],
        [tokenData.budget_monthly_usd, Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1), "monthly"],
    ];
    for (const [capUsd, since, label] of checks) {
        if (!capUsd || capUsd <= 0) continue;
        const spent = await spentRawSince(c, tokenHash, since);
        if (spent >= capUsd * BILLING_RAW_SCALE) {
            return { ok: false, status: 402, code: `budget_${label}_exceeded`, message: `${label} budget cap $${capUsd} reached` };
        }
    }
    return { ok: true };
};

/** After a charged request: fire webhook once per period at 80% and 100%. */
export const maybeSendBudgetAlerts = async (
    c: Context<HonoCustomType>, tokenHash: string, tokenName: string, tokenData: ApiTokenData
): Promise<void> => {
    const url = tokenData.alert_webhook_url;
    if (!url || !/^https:\/\//.test(url)) return;
    await ensureTables(c);
    const now = new Date();
    const periods: Array<[number | undefined, number, string]> = [
        [tokenData.budget_daily_usd, Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()), `daily-${now.toISOString().slice(0, 10)}`],
        [tokenData.budget_monthly_usd, Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1), `monthly-${now.toISOString().slice(0, 7)}`],
    ];
    for (const [capUsd, since, period] of periods) {
        if (!capUsd || capUsd <= 0) continue;
        const spentUsd = (await spentRawSince(c, tokenHash, since)) / BILLING_RAW_SCALE;
        for (const threshold of [80, 100]) {
            if (spentUsd < capUsd * threshold / 100) continue;
            const alertKey = `${tokenHash}:${period}:${threshold}`;
            const inserted = await c.env.DB.prepare(
                `INSERT OR IGNORE INTO budget_alerts (alert_key, sent_at) VALUES (?, ?)`
            ).bind(alertKey, Date.now()).run();
            if (!inserted.meta?.changes) continue;
            await fetch(url, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    type: "budget_alert", token: tokenName, period,
                    thresholdPercent: threshold, spentUsd, capUsd,
                }),
                signal: AbortSignal.timeout(10_000),
            }).catch((e) => console.warn("Budget alert webhook failed:", e));
        }
    }
};
