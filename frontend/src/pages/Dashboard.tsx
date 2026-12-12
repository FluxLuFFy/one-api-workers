import { Card, CardContent } from "@/components/ui/card";
import { Globe, Gauge, BarChart3, Shield, ArrowRight, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useAuthStore } from "@/store/auth";
import { useTranslation } from "react-i18next";

export function Dashboard() {
  const { t } = useTranslation();
  const { openAuthModal } = useAuthStore();

  const features = [
    {
      icon: Globe,
      title: t('dashboard.featureMultiChannel'),
      description: t('dashboard.featureMultiChannelDesc'),
      delay: "0ms",
    },
    {
      icon: Gauge,
      title: t('dashboard.featureLoadBalance'),
      description: t('dashboard.featureLoadBalanceDesc'),
      delay: "50ms",
    },
    {
      icon: BarChart3,
      title: t('dashboard.featureUsageTracking'),
      description: t('dashboard.featureUsageTrackingDesc'),
      delay: "100ms",
    },
    {
      icon: Shield,
      title: t('dashboard.featureSecurity'),
      description: t('dashboard.featureSecurityDesc'),
      delay: "150ms",
    },
  ];

  const steps = [
    { num: "01", title: t('dashboard.step1Title'), desc: t('dashboard.step1Desc'), color: "text-primary" },
    { num: "02", title: t('dashboard.step2Title'), desc: t('dashboard.step2Desc'), color: "text-primary" },
    { num: "03", title: t('dashboard.step3Title'), desc: t('dashboard.step3Desc'), color: "text-primary" },
    { num: "04", title: t('dashboard.step4Title'), desc: t('dashboard.step4Desc'), color: "text-primary" },
  ];

  return (
    <div className="animate-in">
      {/* Hero Section */}
      <div className="relative">
        <div className="px-4 md:px-6 lg:px-8 py-12 md:py-16 lg:py-20">
          <div className="max-w-3xl">
            <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-primary/8 border border-primary/10 text-primary text-sm font-medium mb-6">
              <Sparkles className="h-3.5 w-3.5" />
              <span>{t('dashboard.tagline')}</span>
            </div>
            <h1 className="mb-5 text-[30px] font-semibold leading-[38px] tracking-tight md:text-4xl md:leading-[44px]">
              {t('dashboard.heroTitle')}
            </h1>
            <p className="text-lg md:text-xl text-muted-foreground leading-relaxed mb-8 max-w-2xl whitespace-pre-line">
              {t('dashboard.heroDescription')}
            </p>
            <div className="flex flex-wrap gap-3">
              <Button
                size="lg"
                onClick={openAuthModal}
                className="h-12 px-6 text-[15px] "
              >
                {t('auth.adminLogin')}
                <ArrowRight className="h-4 w-4 ml-1" />
              </Button>
            </div>
          </div>
        </div>

        {/* Decorative elements */}
        <div  />
      </div>

      <div className="px-4 md:px-6 lg:px-8 pb-8 space-y-10">
        {/* Features Grid */}
        <div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 stagger-children">
            {features.map((feature) => (
              <Card
                key={feature.title}
                className="overflow-hidden"
              >
                <CardContent className="p-6 relative">
                  <div className="relative">
                    <div
                      className="w-11 h-11 rounded-lg bg-primary/15 flex items-center justify-center mb-4"
                    >
                      <feature.icon className="h-5 w-5 text-primary" />
                    </div>
                    <h3 className="font-semibold mb-1.5 text-[15px]">{feature.title}</h3>
                    <p className="text-sm text-muted-foreground leading-relaxed">{feature.description}</p>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        </div>

        {/* Quick Start */}
        <Card className="border-0">
          <CardContent className="py-6">
            <div className="pb-4">
              <h2 className="text-lg font-semibold mb-1">{t('dashboard.quickStart')}</h2>
              <p className="text-sm text-muted-foreground">{t('dashboard.quickStartDesc')}</p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6">
              {steps.map((step) => (
                <div key={step.num} className="group">
                  <div className="flex items-start gap-4">
                    <div className="flex-shrink-0">
                      <span
                        className={`text-2xl font-semibold ${step.color} opacity-60 group-hover:opacity-100 transition-opacity`}
                      >
                        {step.num}
                      </span>
                    </div>
                    <div>
                      <h4 className="font-semibold mb-1 text-sm">{step.title}</h4>
                      <p className="text-xs text-muted-foreground leading-relaxed">{step.desc}</p>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>

      </div>
    </div>
  );
}
