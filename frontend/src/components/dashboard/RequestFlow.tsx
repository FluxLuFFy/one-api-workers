import type { LucideIcon } from "lucide-react";

export interface FlowStage {
  icon: LucideIcon;
  title: string;
  description: string;
}

interface RequestFlowProps {
  stages: FlowStage[];
}

export function RequestFlow({ stages }: RequestFlowProps) {
  return (
    <ol>
      {stages.map((stage, index) => (
        <li key={stage.title} className="relative flex gap-4 pb-6 last:pb-0">
          {index < stages.length - 1 && (
            <span aria-hidden="true" className="absolute bottom-0 left-[19px] top-10 w-px bg-border" />
          )}
          <span className="relative flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-md border border-border bg-background text-primary">
            <stage.icon className="h-4 w-4" />
          </span>
          <div className="min-w-0 pt-1">
            <h3 className="text-[15px] font-semibold">{stage.title}</h3>
            <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{stage.description}</p>
          </div>
        </li>
      ))}
    </ol>
  );
}
