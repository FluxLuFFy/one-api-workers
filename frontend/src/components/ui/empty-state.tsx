import * as React from "react";
import { AlertTriangle, Inbox } from "lucide-react";
import { Button } from "./button";
import { cn } from "@/lib/utils";
export function EmptyState({ icon: Icon = Inbox, title, description, action, className }: {
  icon?: React.ComponentType<{ className?: string }>; title: string; description?: string;
  action?: React.ReactNode; className?: string;
}) {
  return (
    <div className={cn("flex flex-col items-center justify-center px-4 py-12 text-center", className)}>
      <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-surface-2 text-muted-foreground"><Icon className="h-6 w-6" /></div>
      <h3 className="text-base font-semibold">{title}</h3>
      {description && <p className="mt-1 max-w-sm text-sm text-muted-foreground">{description}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}
export function ErrorState({ title = "Something went wrong", description, onRetry, className }: {
  title?: string; description?: string; onRetry?: () => void; className?: string;
}) {
  return (
    <div role="alert" className={cn("flex flex-col items-center justify-center px-4 py-12 text-center", className)}>
      <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-error-tint text-destructive"><AlertTriangle className="h-6 w-6" /></div>
      <h3 className="text-base font-semibold">{title}</h3>
      {description && <p className="mt-1 max-w-sm break-words text-sm text-muted-foreground">{description}</p>}
      {onRetry && <Button variant="outline" className="mt-4" onClick={onRetry}>Retry</Button>}
    </div>
  );
}
