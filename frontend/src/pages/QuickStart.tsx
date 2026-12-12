import { useQuery } from "@tanstack/react-query";
import { apiClient } from "@/api/client";
import { PageContainer } from "@/components/ui/page-container";
import { Card, CardContent } from "@/components/ui/card";
import { CopyButton } from "@/components/ui/copy-button";
import { Skeleton } from "@/components/ui/skeleton";
import { GATEWAY_BASE_URL } from "@/lib/gateway";
import { parseChannelConfig, getChannelModels } from "@/lib/channel-models";
import type { Channel } from "@/types";

function Snippet({ title, code }: { title: string; code: string }) {
  return (
    <Card><CardContent className="p-5">
      <div className="mb-3 flex items-center justify-between">
        <h3 className="text-base font-semibold">{title}</h3>
        <CopyButton text={code} title={`Copy ${title} snippet`} />
      </div>
      <pre className="overflow-x-auto whitespace-pre-wrap break-all rounded-lg bg-surface-2 p-4 font-mono text-xs leading-5">{code}</pre>
    </CardContent></Card>
  );
}

export function QuickStart() {
  const channelsQuery = useQuery({
    queryKey: ["inventory", "channels"],
    queryFn: async () => ((await apiClient.getChannels()).data || []) as Channel[],
  });
  const models = [...new Set((channelsQuery.data || [])
    .filter((c) => parseChannelConfig(c).enabled !== false)
    .flatMap((c) => getChannelModels(parseChannelConfig(c)).filter((m) => m.enabled !== false).map((m) => m.name || m.id)))].sort();
  const model = models.includes("Deep") ? "Deep" : models[0] || "YOUR_MODEL";
  return (
    <PageContainer title="Quick Start" description="Point any OpenAI-compatible client at this gateway with a token from the Tokens page.">
      <div className="space-y-6">
        <Card><CardContent className="p-5">
          <h3 className="text-base font-semibold">Base URL</h3>
          <div className="mt-2 flex items-center gap-3">
            <code className="break-all font-mono text-sm">{GATEWAY_BASE_URL}</code>
            <CopyButton text={GATEWAY_BASE_URL} title="Copy base URL" />
          </div>
          <p className="mt-2 text-sm text-muted-foreground">Auth: <code className="font-mono">Authorization: Bearer &lt;your token&gt;</code>. Endpoints: <code className="font-mono">/chat/completions</code>, <code className="font-mono">/responses</code>, <code className="font-mono">/messages</code>, <code className="font-mono">/models</code>.</p>
        </CardContent></Card>
        <Snippet title="curl" code={`curl ${GATEWAY_BASE_URL}/chat/completions \\\n  -H "Authorization: Bearer YOUR_TOKEN" \\\n  -H "Content-Type: application/json" \\\n  -d '{"model": "${model}", "messages": [{"role": "user", "content": "Hi"}]}'`} />
        <Snippet title="Python" code={`from openai import OpenAI\n\nclient = OpenAI(base_url="${GATEWAY_BASE_URL}", api_key="YOUR_TOKEN")\nresp = client.chat.completions.create(\n    model="${model}",\n    messages=[{"role": "user", "content": "Hi"}],\n)\nprint(resp.choices[0].message.content)`} />
        <Snippet title="JavaScript" code={`import OpenAI from "openai";\n\nconst client = new OpenAI({ baseURL: "${GATEWAY_BASE_URL}", apiKey: "YOUR_TOKEN" });\nconst resp = await client.chat.completions.create({\n  model: "${model}",\n  messages: [{ role: "user", content: "Hi" }],\n});\nconsole.log(resp.choices[0].message.content);`} />
        <Card><CardContent className="p-5">
          <h3 className="text-base font-semibold">Available models</h3>
          {channelsQuery.isLoading ? <Skeleton className="mt-3 h-6 w-64" /> : models.length === 0
            ? <p className="mt-2 text-sm text-muted-foreground">No enabled models yet — add a channel first.</p>
            : <div className="mt-3 flex flex-wrap gap-2">{models.map((m) => (
                <span key={m} className="inline-flex items-center gap-1 rounded-full bg-surface-2 px-2.5 py-1 font-mono text-xs">{m}<CopyButton text={m} title={`Copy model ${m}`} /></span>))}
              </div>}
        </CardContent></Card>
      </div>
    </PageContainer>
  );
}
