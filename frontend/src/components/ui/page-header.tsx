import * as React from "react";
import { RefreshCw } from "lucide-react";
import { Button } from "./button";
import { cn } from "@/lib/utils";
export function PageHeader({ title, subtitle, actions, updatedAt, onRefresh, refreshing, className }: {
  title: string; subtitle?: string; actions?: React.ReactNode; updatedAt?: string;
  onRefresh?: () => void; refreshing?: boolean; className?: string;
}) {
  return (
    <div className={cn("mb-6 flex flex-wrap items-start gap-3", className)}>
      <div className="min-w-0 flex-1">
        <h1 className="text-2xl font-semibold leading-8 tracking-tight">{title}</h1>
        {subtitle && <p className="mt-0.5 text-sm text-muted-foreground">{subtitle}</p>}
        {updatedAt && <p className="mt-0.5 text-xs text-muted-foreground">Updated {updatedAt}</p>}
      </div>
      <div className="flex items-center gap-3">
        {onRefresh && (
          <Button variant="outline" size="icon" aria-label="Refresh" title="Refresh" onClick={onRefresh} disabled={refreshing}>
            <RefreshCw className={cn("h-4 w-4", refreshing && "animate-spin")} />
          </Button>
        )}
        {actions}
      </div>
    </div>
  );
}
export function StatCard({ label, value, hint, delta, className }: {
  label: string; value: React.ReactNode; hint?: React.ReactNode;
  delta?: { value: string; positive?: boolean }; className?: string;
}) {
  return (
    <div className={cn("rounded-xl border bg-card p-5 shadow-xs", className)}>
      <p className="text-sm font-medium text-muted-foreground">{label}</p>
      <p className="tabular mt-2 truncate text-[28px] font-semibold leading-9 tracking-tight" title={typeof value === "string" ? value : undefined}>{value}</p>
      <div className="mt-1 flex items-center gap-2 text-xs text-muted-foreground">
        {delta && <span className={cn("rounded-full px-1.5 py-0.5 font-medium", delta.positive ? "bg-success-tint text-success" : "bg-error-tint text-destructive")}>{delta.value}</span>}
        {hint}
      </div>
    </div>
  );
}
export function SegmentedControl<T extends string>({ value, options, onChange, ariaLabel }: {
  value: T; options: Array<{ value: T; label: string }>; onChange: (v: T) => void; ariaLabel?: string;
}) {
  return (
    <div role="tablist" aria-label={ariaLabel} className="inline-flex rounded-lg border bg-surface-2 p-0.5">
      {options.map((o) => (
        <button key={o.value} role="tab" aria-selected={value === o.value} type="button" onClick={() => onChange(o.value)}
          className={cn("min-h-9 rounded-md px-3 text-sm font-medium transition-colors duration-150",
            value === o.value ? "bg-card text-foreground shadow-xs" : "text-muted-foreground hover:text-foreground")}>
          {o.label}
        </button>
      ))}
    </div>
  );
}
export function StatusDot({ tone, label }: { tone: "success" | "warning" | "error" | "muted"; label: string }) {
  const c = { success: "bg-success", warning: "bg-warning", error: "bg-destructive", muted: "bg-text-disabled" }[tone];
  return <span className="inline-flex items-center gap-1.5 text-sm"><span className={cn("h-2 w-2 rounded-full", c)} />{label}</span>;
}
