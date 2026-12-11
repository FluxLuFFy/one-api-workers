import { describe, expect, test } from "bun:test";
import { scrubPiiText, normalizeFeatures } from "../src/features";

describe("guardrails-lite", () => {
    test("scrubs email, api key, card", () => {
        const out = scrubPiiText("mail me at a@b.com key sk-1234567890abcdefghij card 4111 1111 1111 1111");
        expect(out).not.toContain("a@b.com");
        expect(out).not.toContain("sk-1234");
        expect(out).not.toContain("4111");
    });
    test("normalize features clamps ttl", () => {
        expect(normalizeFeatures({ cache: { enabled: true, ttlSeconds: 5 } }).cache.ttlSeconds).toBe(60);
        expect(normalizeFeatures(null).guardrails.scrubPii).toBe(false);
    });
});
