import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { AnalyticsBreakdownItem } from "@/types";
import { cn, formatCompactNumber, formatCurrency } from "@/lib/utils";
import { useTranslation } from "react-i18next";
import { Skeleton } from "@/components/ui/skeleton";
import { Progress } from "@/components/ui/progress";

const formatPercent = (value: number): string => `${(value * 100).toFixed(1)}%`;

type BreakdownChartCardProps = {
  title: string;
  description: string;
  items?: AnalyticsBreakdownItem[];
  isLoading?: boolean;
  isError?: boolean;
  barClassName?: string;
  badgeClassName?: string;
  displayDecimals: number;
};

export function BreakdownChartCard({
  title,
  description,
  items = [],
  isLoading,
  isError,
  barClassName,
  badgeClassName,
  displayDecimals,
}: BreakdownChartCardProps) {
  const { t } = useTranslation();
  const visibleItems = items.slice(0, 6);
  const maxRequests = Math.max(...visibleItems.map((item) => item.requests), 1);

  return (
    <Card className="overflow-hidden border-0">
      <CardHeader className="pb-4">
        <CardTitle className="text-lg">{title}</CardTitle>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {isLoading ? (
          Array.from({ length: 4 }, (_, index) => (
            <div key={index} className="space-y-3">
              <Skeleton className="h-4 w-1/3" />
              <Skeleton className="h-2 w-full rounded-full" />
            </div>
          ))
        ) : isError ? (
          <div className="px-4 py-8 text-center text-sm text-muted-foreground">
            {t('analytics.breakdownLoadFailed')}
          </div>
        ) : visibleItems.length === 0 ? (
          <div className="px-4 py-8 text-center text-sm text-muted-foreground">
            {t('analytics.breakdownEmpty')}
          </div>
        ) : (
          visibleItems.map((item, index) => {
            const width = item.requests > 0 ? Math.max((item.requests / maxRequests) * 100, 6) : 0;

            return (
              <div key={`${title}-${item.label}-${index}`}>
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span
                        className={cn(
                          "inline-flex h-6 w-6 items-center justify-center rounded-full text-xs font-semibold",
                          badgeClassName || "bg-primary/10 text-primary",
                        )}
                      >
                        {index + 1}
                      </span>
                      <div className="truncate font-medium">
                        {item.label}

                        <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
                          <span>{t('analytics.breakdownSuccessRate', { rate: formatPercent(item.successRate) })}</span>
                          <span>{t('analytics.breakdownTokens', { count: formatCompactNumber(item.totalTokens) })}</span>
                          <span>{t('analytics.breakdownCost', { cost: formatCurrency(item.totalCost, displayDecimals) })}</span>
                        </div>
                      </div>
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="font-semibold">{formatCompactNumber(item.requests)}</div>
                    <div className="text-xs text-muted-foreground">{Math.round(item.avgLatencyMs)} ms</div>
                  </div>
                </div>

                <Progress className="mt-2" value={width} indicatorClassName={barClassName} />
              </div>
            );
          })
        )}
      </CardContent>
    </Card>
  );
}
