import { useMemo, useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { CopyButton } from "@/components/ui/copy-button";
import { cn } from "@/lib/utils";
import { Terminal } from "lucide-react";

export const GATEWAY_BASE_URL = "https://api.hosters.club/v1";

type SnippetTab = "curl" | "python" | "javascript";

function buildSnippets(model: string): Record<SnippetTab, string> {
  const safeModel = model || "YOUR_MODEL";
  return {
    curl: `curl ${GATEWAY_BASE_URL}/chat/completions \\
  -H "Authorization: Bearer YOUR_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{
    "model": "${safeModel}",
    "messages": [{"role": "user", "content": "Hi"}]
  }'`,
    python: `from openai import OpenAI

client = OpenAI(
    base_url="${GATEWAY_BASE_URL}",
    api_key="YOUR_API_KEY",
)

reply = client.chat.completions.create(
    model="${safeModel}",
    messages=[{"role": "user", "content": "Hi"}],
)
print(reply.choices[0].message.content)`,
    javascript: `import OpenAI from "openai";

const client = new OpenAI({
  baseURL: "${GATEWAY_BASE_URL}",
  apiKey: "YOUR_API_KEY",
});

const reply = await client.chat.completions.create({
  model: "${safeModel}",
  messages: [{ role: "user", content: "Hi" }],
});
console.log(reply.choices[0].message.content);`,
  };
}

export function QuickStartPanel({ models }: { models: string[] }) {
  const [tab, setTab] = useState<SnippetTab>("curl");
  const [selectedModel, setSelectedModel] = useState("");
  const model = selectedModel && models.includes(selectedModel) ? selectedModel : models[0] || "";
  const snippets = useMemo(() => buildSnippets(model), [model]);

  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <CardTitle className="flex items-center gap-2 text-base">
              <Terminal className="h-4 w-4 text-primary" />
              Quick start
            </CardTitle>
            <CardDescription className="mt-1">
              Point any OpenAI-compatible client at this gateway.
            </CardDescription>
          </div>
          {models.length > 0 && (
            <div className="flex items-center gap-2">
              <Select
                className="h-9 w-56"
                value={model}
                onChange={(event) => setSelectedModel(event.target.value)}
                aria-label="Quick start model"
              >
                {models.map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </Select>
              <CopyButton text={model} title="Copy model name" />
            </div>
          )}
        </div>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="flex items-center justify-between gap-3 rounded-md border bg-muted/40 px-3 py-2">
          <div className="min-w-0">
            <div className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">Base URL</div>
            <div className="truncate font-mono text-sm">{GATEWAY_BASE_URL}</div>
          </div>
          <CopyButton text={GATEWAY_BASE_URL} label="Copy" title="Copy base URL" />
        </div>

        <div className="flex items-center justify-between gap-3">
          <div className="flex gap-1" role="tablist" aria-label="Snippet language">
            {(["curl", "python", "javascript"] as SnippetTab[]).map((name) => (
              <Button
                key={name}
                type="button"
                size="sm"
                variant={tab === name ? "default" : "ghost"}
                className={cn("h-8 px-3 capitalize", tab !== name && "text-muted-foreground")}
                onClick={() => setTab(name)}
                role="tab"
                aria-selected={tab === name}
              >
                {name === "javascript" ? "JavaScript" : name}
              </Button>
            ))}
          </div>
          <CopyButton text={snippets[tab]} label="Copy snippet" />
        </div>

        <pre className="overflow-x-auto rounded-md border bg-[#0b0c0e] p-4 font-mono text-[12.5px] leading-relaxed text-zinc-200">
          {snippets[tab]}
        </pre>
        <p className="text-xs text-muted-foreground">
          Replace <span className="font-mono">YOUR_API_KEY</span> with a token from the Tokens page.
        </p>
      </CardContent>
    </Card>
  );
}
