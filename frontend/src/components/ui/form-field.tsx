import * as React from "react";
import { AlertCircle } from "lucide-react";
import { cn } from "@/lib/utils";
export function FormField({ label, htmlFor, required, helper, error, className, children }: {
  label: string; htmlFor?: string; required?: boolean; helper?: React.ReactNode; error?: string;
  className?: string; children: React.ReactNode;
}) {
  return (
    <div className={cn("space-y-1.5", className)}>
      <label htmlFor={htmlFor} className="block text-sm font-medium text-foreground">
        {label}{required && <span className="text-destructive" aria-hidden> *</span>}
      </label>
      {children}
      {error
        ? <p role="alert" className="flex items-center gap-1.5 text-xs text-destructive"><AlertCircle className="h-3.5 w-3.5 shrink-0" />{error}</p>
        : helper ? <p className="text-xs leading-[18px] text-muted-foreground">{helper}</p> : null}
    </div>
  );
}
