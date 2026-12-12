import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";

const read = (p: string) => readFileSync(p, "utf8");

// Regression: form-init effects depended on query `data`, so every background
// refetch reloaded saved config over in-progress edits (deleted text
// reappeared). Forms must initialize once per route.
describe("console form guards", () => {
  test("channels form initializes once per route", () => {
    const s = read("frontend/src/pages/Channels.tsx");
    expect(s).toContain("initializedRouteRef");
    expect(s).toContain("if (initializedRouteRef.current === routeId) return;");
  });
  test("tokens form initializes once per route", () => {
    const s = read("frontend/src/pages/Tokens.tsx");
    expect(s).toContain("initializedRouteRef");
    expect(s).toContain("if (initializedRouteRef.current === routeId) return;");
  });
  test("pricing hydrates once, refetch only appends new models", () => {
    const s = read("frontend/src/pages/Pricing.tsx");
    expect(s).toContain("if (!hasHydratedRef.current)");
    expect(s).toContain("PricingNumberInput");
  });
  test("settings hydrates once", () => {
    const s = read("frontend/src/pages/SystemSettings.tsx");
    expect(s).toContain("hasHydratedRef.current) {\n      return;");
  });
  test("playground pasted unknown token still offers models", () => {
    const s = read("frontend/src/pages/ApiTest.tsx");
    expect(s).toContain("Pasted token not in the saved list");
    expect(s).toContain("formatUsage");
  });
  test("playground errors keep upstream message, no admin logout", () => {
    const s = read("frontend/src/api/client.ts");
    expect(s).toContain("preserveErrorMessage: true");
    expect(s).toContain("errorData?.error?.message");
  });
});
