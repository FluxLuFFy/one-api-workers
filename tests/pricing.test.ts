import { describe, expect, test } from "bun:test";
import { calculateRequestCostRaw, calculateTokenRateCostRaw, calculateCacheSavingsRaw } from "../src/billing";
import { normalizeUsage } from "../src/providers/shared/usage-utils";

describe("pricing units (USD per 1M tokens, raw 1e9=$1)", () => {
    test("volume: 1M input tokens at $3/1M = $3 raw", () => {
        expect(calculateTokenRateCostRaw(1_000_000, 3)).toBe(3_000_000_000);
    });
    test("volume: 1000 in @2 + 500 cached @0.2 + 500 out @8", () => {
        const raw = calculateTokenRateCostRaw(1000, 2) + calculateTokenRateCostRaw(500, 0.2) + calculateTokenRateCostRaw(500, 8);
        expect(raw).toBe(2_000_000 + 100_000 + 4_000_000);
    });
    test("request mode: $0.01 per request raw", () => {
        expect(calculateRequestCostRaw(0.01)).toBe(10_000_000);
    });
    test("cache savings: 500 cached, input 2, cache 0.2", () => {
        expect(calculateCacheSavingsRaw(500, 2, 0.2)).toBe(900_000);
    });
});

describe("usage normalization never double-charges cached", () => {
    test("OpenAI chat: prompt includes cached, normalized prompt excludes it", () => {
        const u = normalizeUsage({ prompt_tokens: 1500, completion_tokens: 500, prompt_tokens_details: { cached_tokens: 500 } });
        expect(u?.prompt_tokens).toBe(1000);
        expect(u?.cached_tokens).toBe(500);
    });
    test("Responses: input includes cached", () => {
        const u = normalizeUsage({ input_tokens: 1500, output_tokens: 500, input_tokens_details: { cached_tokens: 500 } });
        expect(u?.prompt_tokens).toBe(1000);
        expect(u?.cached_tokens).toBe(500);
    });
    test("cache creation extracted separately", () => {
        const u = normalizeUsage({ prompt_tokens: 1000, completion_tokens: 10, prompt_tokens_details: { cached_tokens: 200, cache_creation_tokens: 300 } });
        expect(u?.cache_creation_tokens).toBe(300);
        expect(u?.prompt_tokens).toBe(800);
    });
});
