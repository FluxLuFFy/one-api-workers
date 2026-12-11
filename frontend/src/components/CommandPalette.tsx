import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { apiClient } from "@/api/client";
import { copyToClipboard } from "@/lib/utils";
import { useToast } from "@/components/ui/use-toast";
import { BarChart3, Cpu, FileText, Key, Link as LinkIcon, Search, SlidersHorizontal, TestTube2, DollarSign } from "lucide-react";

interface PaletteItem {
  id: string;
  label: string;
  hint: string;
  icon: React.ComponentType<{ className?: string }>;
  action: () => void;
}

const PAGE_ITEMS: Array<{ label: string; hint: string; href: string; icon: PaletteItem["icon"] }> = [
  { label: "Dashboard", hint: "Overview and analytics", href: "/dashboard", icon: BarChart3 },
  { label: "Channels", hint: "Upstream providers", href: "/channels", icon: LinkIcon },
  { label: "Tokens", hint: "API keys and quotas", href: "/tokens", icon: Key },
  { label: "Pricing", hint: "Model pricing", href: "/pricing", icon: DollarSign },
  { label: "Usage logs", hint: "Request history", href: "/usage-logs", icon: FileText },
  { label: "API test", hint: "Try a request", href: "/api-test", icon: TestTube2 },
  { label: "Settings", hint: "System settings", href: "/settings", icon: SlidersHorizontal },
];

function parseConfig(value: unknown): Record<string, any> {
  if (!value) return {};
  if (typeof value === "string") {
    try { return JSON.parse(value); } catch { return {}; }
  }
  return value as Record<string, any>;
}

/** Ctrl/Cmd+K palette: jump to pages, channels, tokens; copy model names. */
export function CommandPalette({ enabled }: { enabled: boolean }) {
  const navigate = useNavigate();
  const { addToast } = useToast();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const [remoteItems, setRemoteItems] = useState<PaletteItem[]>([]);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        if (!enabled) return;
        event.preventDefault();
        setOpen((prev) => !prev);
        setQuery("");
        setActiveIndex(0);
      }
      if (event.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [enabled]);

  useEffect(() => {
    if (!open) return;
    inputRef.current?.focus();
    let cancelled = false;
    (async () => {
      try {
        const [channelsRes, tokensRes] = await Promise.all([apiClient.getChannels(), apiClient.getTokens()]);
        if (cancelled) return;
        const items: PaletteItem[] = [];
        const channels = (channelsRes.data || []) as Array<{ key: string; value: unknown }>;
        const modelNames = new Set<string>();
        for (const channel of channels) {
          const config = parseConfig(channel.value);
          items.push({
            id: `channel-${channel.key}`,
            label: config.name || channel.key,
            hint: `Channel · ${config.type || ""} · ${channel.key}`,
            icon: LinkIcon,
            action: () => navigate(`/channels/edit/${encodeURIComponent(channel.key)}`),
          });
          for (const model of config.models || []) {
            if (model?.name && model.enabled !== false) modelNames.add(model.name);
          }
        }
        for (const name of modelNames) {
          items.push({
            id: `model-${name}`,
            label: name,
            hint: "Model · Enter copies the name",
            icon: Cpu,
            action: async () => {
              try {
                await copyToClipboard(name);
                addToast(`Copied model name: ${name}`, "success");
              } catch {
                addToast("Copy failed", "error");
              }
            },
          });
        }
        const tokens = (tokensRes.data || []) as Array<{ key: string; value: unknown }>;
        for (const token of tokens) {
          const config = parseConfig(token.value);
          items.push({
            id: `token-${token.key}`,
            label: config.name || token.key,
            hint: "Token · edit quota and channels",
            icon: Key,
            action: () => navigate(`/tokens/edit/${encodeURIComponent(token.key)}`),
          });
        }
        setRemoteItems(items);
      } catch {
        if (!cancelled) setRemoteItems([]);
      }
    })();
    return () => { cancelled = true; };
  }, [open, navigate, addToast]);

  const items = useMemo<PaletteItem[]>(() => {
    const pageItems: PaletteItem[] = PAGE_ITEMS.map((page) => ({
      id: `page-${page.href}`,
      label: page.label,
      hint: page.hint,
      icon: page.icon,
      action: () => navigate(page.href),
    }));
    const all = [...pageItems, ...remoteItems];
    const q = query.trim().toLowerCase();
    if (!q) return all.slice(0, 12);
    return all
      .filter((item) => item.label.toLowerCase().includes(q) || item.hint.toLowerCase().includes(q))
      .slice(0, 12);
  }, [query, remoteItems, navigate]);

  if (!open || !enabled) return null;

  const runItem = (item: PaletteItem) => {
    setOpen(false);
    item.action();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center px-4 pt-[12vh]" role="dialog" aria-modal="true" aria-label="Command palette">
      <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={() => setOpen(false)} />
      <div className="animate-in relative w-full max-w-xl overflow-hidden rounded-lg border bg-popover shadow-2xl">
        <div className="flex items-center gap-3 border-b px-4">
          <Search className="h-4 w-4 shrink-0 text-muted-foreground" />
          <input
            ref={inputRef}
            value={query}
            onChange={(event) => { setQuery(event.target.value); setActiveIndex(0); }}
            onKeyDown={(event) => {
              if (event.key === "ArrowDown") {
                event.preventDefault();
                setActiveIndex((prev) => Math.min(prev + 1, items.length - 1));
              } else if (event.key === "ArrowUp") {
                event.preventDefault();
                setActiveIndex((prev) => Math.max(prev - 1, 0));
              } else if (event.key === "Enter" && items[activeIndex]) {
                runItem(items[activeIndex]);
              }
            }}
            placeholder="Search pages, channels, tokens, models…"
            className="h-12 w-full bg-transparent text-sm outline-none placeholder:text-muted-foreground"
          />
          <kbd className="rounded border bg-muted px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">ESC</kbd>
        </div>
        <div className="max-h-[50vh] overflow-y-auto p-2">
          {items.length === 0 ? (
            <div className="px-3 py-8 text-center text-sm text-muted-foreground">No matches for “{query}”</div>
          ) : (
            items.map((item, index) => (
              <button
                key={item.id}
                type="button"
                onMouseEnter={() => setActiveIndex(index)}
                onClick={() => runItem(item)}
                className={`flex w-full items-center gap-3 rounded-md px-3 py-2.5 text-left transition-colors ${
                  index === activeIndex ? "bg-primary/15" : "hover:bg-muted/60"
                }`}
              >
                <item.icon className={`h-4 w-4 shrink-0 ${index === activeIndex ? "text-primary" : "text-muted-foreground"}`} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">{item.label}</span>
                  <span className="block truncate text-xs text-muted-foreground">{item.hint}</span>
                </span>
              </button>
            ))
          )}
        </div>
        <div className="border-t px-4 py-2 text-[11px] text-muted-foreground">
          ↑↓ navigate · Enter open · Ctrl+K anywhere
        </div>
      </div>
    </div>
  );
}
