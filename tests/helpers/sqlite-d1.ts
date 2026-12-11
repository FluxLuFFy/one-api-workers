import { Database, type SQLQueryBindings } from "bun:sqlite";
import { Context } from "hono";

// Execute production SQL against an isolated SQLite database. Async boundaries
// deliberately allow concurrent callers to interleave between statements.
export function createTestDatabase() {
    const sqlite = new Database(":memory:");
    const prepare = (sql: string, params: SQLQueryBindings[] = []) => ({
        bind: (...values: SQLQueryBindings[]) => prepare(sql, values),
        execute() {
            const results = sqlite.query(sql).all(...params);
            const changes = sqlite.query("SELECT changes() AS count").get() as { count: number };
            return { success: true, results, meta: { changes: changes.count } };
        },
        async first(column?: string) {
            const row = sqlite.query(sql).get(...params) as Record<string, unknown> | null;
            return column ? row?.[column] ?? null : row;
        },
        async all() {
            return { success: true, results: sqlite.query(sql).all(...params) };
        },
        async run() {
            const result = sqlite.query(sql).run(...params);
            return { success: true, meta: { changes: result.changes } };
        },
    });
    const database = {
        prepare,
        async exec(sql: string) { sqlite.exec(sql); },
        async batch(statements: ReturnType<typeof prepare>[]) {
            // Match D1: the whole batch runs without another caller interleaving.
            return sqlite.transaction(() => statements.map(statement => statement.execute()))();
        },
    };
    // In-memory R2 mock: config (channels/tokens/settings) lives in R2 in
    // the hybrid deployment, so tests need CONFIG_R2 alongside D1.
    const r2Store = new Map<string, string>();
    const configR2 = {
        async get(key: string) {
            const value = r2Store.get(key);
            return value === undefined ? null : { text: async () => value };
        },
        async head(key: string) {
            return r2Store.has(key) ? {} : null;
        },
        async put(key: string, value: string) {
            r2Store.set(key, value);
            return {};
        },
        async delete(key: string) {
            r2Store.delete(key);
        },
        async list(options?: { prefix?: string }) {
            const prefix = options?.prefix || "";
            return {
                objects: [...r2Store.keys()]
                    .filter((key) => key.startsWith(prefix))
                    .map((key) => ({ key })),
                truncated: false,
            };
        },
    };
    const context = new Context<HonoCustomType>(new Request("http://localhost/"), {
        env: { DB: database, CONFIG_R2: configR2 } as unknown as CloudflareBindings,
    });
    return { sqlite, database, context, close: () => sqlite.close() };
}
