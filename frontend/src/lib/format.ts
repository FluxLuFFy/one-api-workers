// Single formatting source (Untitled type spec). Pages import from here.
import { parseUtcTimestamp } from "./utils";
export function formatTokens(n: number): string {
  if (!Number.isFinite(n)) return "—";
  const a = Math.abs(n);
  if (a >= 1_000_000) return `${(n / 1_000_000).toFixed(a >= 100_000_000 ? 0 : 1)}M`;
  if (a >= 10_000) return `${(n / 1_000).toFixed(1)}K`;
  return new Intl.NumberFormat("en-US").format(Math.round(n));
}
export const formatCount = (n: number) => new Intl.NumberFormat("en-US").format(Math.round(n || 0));
/** Adaptive USD: <$0.01 -> 6dp, <$1 -> 4dp, else 2dp. Same everywhere. */
export function formatUsd(v: number): string {
  if (!Number.isFinite(v)) return "—";
  const a = Math.abs(v);
  if (a !== 0 && a < 0.01) return `$${v.toFixed(6)}`;
  if (a < 1) return `$${v.toFixed(4)}`;
  return `$${v.toFixed(2)}`;
}
export function formatLatency(ms: number): string {
  if (!ms || !Number.isFinite(ms)) return "—";
  return ms < 1000 ? `${Math.round(ms)}ms` : `${(ms / 1000).toFixed(2)}s`;
}
export const formatPercent1 = (v: number) => `${(v || 0).toFixed(1)}%`;
export function formatTimestamp(value?: string | number | null): string {
  if (!value) return "—";
  const d = typeof value === "number" ? new Date(value) : parseUtcTimestamp(value) ?? new Date(value);
  if (Number.isNaN(d.getTime())) return String(value);
  return d.toLocaleString("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false, timeZoneName: "short" });
}
export function relativeTime(value?: string | number | null): string {
  if (!value) return "—";
  const d = typeof value === "number" ? value : (parseUtcTimestamp(value)?.getTime() ?? new Date(value).getTime());
  const s = Math.max(0, (Date.now() - d) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}
