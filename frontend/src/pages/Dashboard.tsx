import { ArrowRight, BarChart3, Gauge, Globe, Shield } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { QuickStart } from "@/components/dashboard/QuickStart";
import { RequestFlow, type FlowStage } from "@/components/dashboard/RequestFlow";
import { useAuthStore } from "@/store/auth";

const SUPPORTED_PROVIDERS = ["OpenAI", "OpenAI Responses", "Claude", "Gemini", "Azure OpenAI"];

export function Dashboard() {
  const { t } = useTranslation();
  const { openAuthModal } = useAuthStore();

  const flowStages: FlowStage[] = [
    {
      icon: Shield,
      title: t("dashboard.featureSecurity"),
      description: t("dashboard.featureSecurityDesc"),
    },
    {
      icon: Globe,
      title: t("dashboard.featureMultiChannel"),
      description: t("dashboard.featureMultiChannelDesc"),
    },
    {
      icon: Gauge,
      title: t("dashboard.featureLoadBalance"),
      description: t("dashboard.featureLoadBalanceDesc"),
    },
    {
      icon: BarChart3,
      title: t("dashboard.featureUsageTracking"),
      description: t("dashboard.featureUsageTrackingDesc"),
    },
  ];

  const quickStartSteps = [
    { title: t("dashboard.step1Title"), description: t("dashboard.step1Desc") },
    { title: t("dashboard.step2Title"), description: t("dashboard.step2Desc") },
    { title: t("dashboard.step3Title"), description: t("dashboard.step3Desc") },
    { title: t("dashboard.step4Title"), description: t("dashboard.step4Desc") },
  ];

  return (
    <div className="animate-in space-y-14 px-4 py-10 md:px-6 md:py-14 lg:px-8">
      <section className="grid gap-10 lg:grid-cols-[1.1fr_1fr] lg:items-center">
        <div className="max-w-xl">
          <p className="font-mono text-xs uppercase tracking-[0.18em] text-primary">
            {t("dashboard.tagline")}
          </p>
          <h1 className="mt-4 text-4xl font-semibold leading-[1.1] tracking-tight md:text-5xl">
            {t("dashboard.heroTitle")}
          </h1>
          <p className="mt-5 whitespace-pre-line text-base leading-relaxed text-muted-foreground md:text-lg">
            {t("dashboard.heroDescription")}
          </p>
          <div className="mt-8">
            <Button size="lg" onClick={openAuthModal} className="h-11 px-5">
              {t("auth.adminLogin")}
              <ArrowRight className="ml-1 h-4 w-4" />
            </Button>
          </div>
        </div>

        <Card>
          <CardContent className="p-6 md:p-8">
            <h2 className="font-mono text-xs uppercase tracking-[0.18em] text-muted-foreground">
              {t("dashboard.flowTitle")}
            </h2>
            <p className="mb-6 mt-2 text-sm text-muted-foreground">{t("dashboard.flowDesc")}</p>
            <RequestFlow stages={flowStages} />
          </CardContent>
        </Card>
      </section>

      <QuickStart
        title={t("dashboard.quickStart")}
        description={t("dashboard.quickStartDesc")}
        steps={quickStartSteps}
      />

      <section
        aria-label={t("dashboard.supportedEndpoints")}
        className="flex flex-col gap-4 border-t border-border pt-8 md:flex-row md:items-center md:justify-between"
      >
        <p className="font-mono text-xs uppercase tracking-[0.18em] text-muted-foreground">
          {t("dashboard.supportedEndpoints")}
        </p>
        <ul className="flex flex-wrap gap-2">
          {SUPPORTED_PROVIDERS.map((name) => (
            <li key={name} className="rounded-md border border-border bg-card px-3 py-1.5 font-mono text-xs">
              {name}
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
