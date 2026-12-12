import { describe, expect, test } from "bun:test";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const read = (p: string) => readFileSync(p, "utf8");
function allSrc(dir = "frontend/src"): string {
  return readdirSync(dir).map((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? allSrc(p) : read(p);
  }).join("\n");
}

describe("frontend rebuild v2 guards", () => {
  test("clean provider names, banned label absent everywhere", () => {
    const src = allSrc();
    expect(src).not.toContain("OpenAI Responses");
    expect(read("frontend/src/lib/provider-labels.ts")).toContain('"Responses API"');
    expect(read("frontend/src/lib/provider-labels.ts")).toContain("OpenAI Compatible");
  });
  test("presets are name + host only, no model lists", () => {
    const s = read("frontend/src/pages/Channels.tsx");
    const presets = s.slice(s.indexOf("providerPresets"), s.indexOf("providerGroupOf"));
    expect(presets).not.toContain("models");
    expect(presets).toContain("host:");
  });
  test("overview has no curl/snippets; quick start is its own page", () => {
    expect(read("frontend/src/pages/Analytics.tsx")).not.toContain("curl");
    expect(read("frontend/src/pages/Dashboard.tsx")).not.toContain("curl");
    expect(read("frontend/src/App.tsx")).toContain("/quick-start");
  });
  test("sticky save + unsaved guard on channel and token forms", () => {
    for (const p of ["frontend/src/pages/Channels.tsx", "frontend/src/pages/Tokens.tsx"]) {
      expect(read(p)).toContain("StickySaveBar");
    }
    expect(read("frontend/src/pages/Channels.tsx")).toContain("beforeunload");
  });
  test("settings has the five sections", () => {
    const s = read("frontend/src/pages/SystemSettings.tsx");
    for (const id of ["settings-general", "settings-cache", "settings-guardrails", "settings-alerts", "settings-danger"]) {
      expect(s).toContain(id);
    }
  });
  test("playground: responses endpoint, view request, auto routing", () => {
    const s = read("frontend/src/pages/ApiTest.tsx");
    expect(s).toContain("/v1/responses");
    expect(s).toContain("View request");
    expect(s).toContain("Auto (routing)");
    expect(s).toContain("handleStopStreaming");
  });
  test("no glow/gradient/glass utilities remain", () => {
    const css = read("frontend/src/index.css");
    expect(css).not.toContain("backdrop-filter: blur(16px)");
    expect(css).not.toContain("hover-lift");
  });
});
