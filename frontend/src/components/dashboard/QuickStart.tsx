interface QuickStartStep {
  title: string;
  description: string;
}

interface QuickStartProps {
  title: string;
  description: string;
  steps: QuickStartStep[];
}

export function QuickStart({ title, description, steps }: QuickStartProps) {
  return (
    <section aria-labelledby="quick-start-title" className="rounded-lg border border-border bg-card p-6 md:p-8">
      <div className="max-w-2xl">
        <h2 id="quick-start-title" className="text-xl font-semibold">
          {title}
        </h2>
        <p className="mt-1.5 text-sm text-muted-foreground">{description}</p>
      </div>
      <ol className="mt-8 grid gap-px overflow-hidden rounded-md border border-border bg-border sm:grid-cols-2 lg:grid-cols-4">
        {steps.map((step, index) => (
          <li key={step.title} className="flex flex-col gap-3 bg-card p-5">
            <span className="font-mono text-xs text-primary">{String(index + 1).padStart(2, "0")}</span>
            <h3 className="text-sm font-semibold">{step.title}</h3>
            <p className="text-xs leading-relaxed text-muted-foreground">{step.description}</p>
          </li>
        ))}
      </ol>
    </section>
  );
}
