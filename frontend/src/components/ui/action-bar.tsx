import * as React from "react";
import { cn } from "@/lib/utils";
/** 12px gap, primary rightmost (desktop) / stacked primary-on-top (mobile). */
export function ActionBar({ className, children }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("flex flex-col-reverse gap-3 sm:flex-row sm:items-center sm:justify-end [&>*]:w-full sm:[&>*]:w-auto", className)}>{children}</div>;
}
/** Sticky save bar with unsaved indicator + safe-area padding. */
export function StickySaveBar({ dirty, children, className }: { dirty?: boolean; children: React.ReactNode; className?: string }) {
  return (
    <div className={cn("sticky bottom-0 z-20 -mx-4 mt-6 border-t bg-card/95 px-4 py-3 pb-safe backdrop-blur sm:-mx-6 sm:px-6", className)}>
      <div className="flex flex-col-reverse gap-3 sm:flex-row sm:items-center">
        <span aria-live="polite" className="flex items-center gap-2 text-sm text-muted-foreground">
          {dirty ? <><span className="h-2 w-2 rounded-full bg-warning" /> Unsaved changes</> : "All changes saved"}
        </span>
        <div className="flex flex-col-reverse gap-3 sm:ml-auto sm:flex-row sm:items-center [&>*]:w-full sm:[&>*]:w-auto">{children}</div>
      </div>
    </div>
  );
}
