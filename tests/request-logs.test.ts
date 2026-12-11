import { expect, test } from "bun:test";
import { createTestDatabase } from "./helpers/sqlite-d1";
import db from "../src/db";
import {
    writeUsageFailureEvent,
    writeUsageSuccessEvent,
    type UsageLogContext,
} from "../src/analytics/usage-logger";
import {
    queryUsageBreakdown,
    queryUsageEvents,
    queryUsageLogRecords,
    queryUsageOverview,
    queryUsageTrend,
} from "../src/analytics/query";

const makeContext = (overrides: Partial<UsageLogContext> = {}): UsageLogContext => ({
    routeId: "chat-completions",
    tokenHash: "abc123",
    tokenName: "test-token",
    channelKey: "deep",
    providerType: "openai",
    requestedModel: "Deep",
    upstreamModel: "Deepseek-4.1-flash-1017-SS+",
    streamMode: "sync",
    requestId: "req-1",
    traceId: "trace-1",
    clientIp: "203.0.113.1",
    userAgent: "test",
    country: "",
    region: "",
    city: "",
    colo: "",
    timezone: "",
    startedAt: Date.now() - 120,
    trackingState: { retryCount: 0, upstreamStatus: 200 },
    ...overrides,
});

const flush = () => new Promise((resolve) => setTimeout(resolve, 50));

test("D1 request logs drive overview/trend/breakdown/events/logs", async () => {
    const fixture = createTestDatabase();
    try {
        await db.initialize(fixture.context);
        writeUsageSuccessEvent(
            fixture.context,
            makeContext(),
            { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
            { totalCost: 100, cacheCost: 0 }
        );
        writeUsageSuccessEvent(
            fixture.context,
            makeContext({ requestId: "req-2" }),
            { prompt_tokens: 20, completion_tokens: 10, cached_tokens: 4 },
            { totalCost: 200, cacheCost: 10 }
        );
        writeUsageFailureEvent(
            fixture.context,
            makeContext({
                requestId: "req-3",
                requestedModel: "Nope",
                trackingState: { retryCount: 0, upstreamStatus: 400 },
            }),
            { errorCode: "model_not_supported", errorSummary: "Model not supported: Nope" }
        );
        await flush();

        const overview = await queryUsageOverview(fixture.context, "24h");
        expect(overview.totals.requests).toBe(3);
        expect(overview.totals.successes).toBe(2);
        expect(overview.totals.failures).toBe(1);
        expect(overview.totals.promptTokens).toBe(30);
        expect(overview.totals.completionTokens).toBe(15);
        // second row total = prompt + completion + cached
        expect(overview.totals.totalTokens).toBe(15 + 34);
        expect(overview.windows.today.requests).toBe(3);
        expect(overview.windows.last30Days.requests).toBe(3);

        const trend = await queryUsageTrend(fixture.context, "24h");
        expect(trend.points.reduce((sum, point) => sum + point.requests, 0)).toBe(3);

        const byModel = await queryUsageBreakdown(fixture.context, "24h", "model");
        expect(byModel.items.find((item) => item.label === "Deep")?.requests).toBe(2);
        expect(byModel.items.find((item) => item.label === "Nope")?.failures).toBe(1);

        const events = await queryUsageEvents(fixture.context, "24h", "10");
        expect(events.sampled).toBe(false);
        expect(events.items.length).toBe(3);
        expect(events.items[0].result).toBe("failure");

        const logs = await queryUsageLogRecords(fixture.context, {
            dimension: "model",
            keyword: "Deep",
            result: "success",
        });
        expect(logs.total).toBe(2);
        expect(logs.items.every((item) => item.result === "success")).toBe(true);
    } finally {
        fixture.close();
    }
});
