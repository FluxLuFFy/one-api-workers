import { useQuery } from "@tanstack/react-query";
import { apiClient } from "@/api/client";
import {
  AnalyticsOverviewData,
  AnalyticsTrendData,
  AnalyticsBreakdownData,
  AnalyticsRange,
  AnalyticsBreakdownDimension,
} from "@/types";
import { BreakdownChartCard } from "@/components/analytics/BreakdownChartCard";
import { TrendBarChart } from "@/components/analytics/TrendBarChart";
import { PageContainer } from "@/components/ui/page-container";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { useBillingConfig } from "@/hooks/use-billing-config";
import { readScopedCache, writeScopedCache } from "@/lib/local-cache";
import { cn, formatCompactNumber, formatCurrency } from "@/lib/utils";
import { Activity, CircleDollarSign, Clock3, Cpu, DatabaseZap, Key, Link as LinkIcon, RefreshCw, ShieldCheck } from "lucide-react";
import { GATEWAY_BASE_URL } from "@/lib/gateway";
import { CopyButton } from "@/components/ui/copy-button";
import { Skeleton } from "@/components/ui/skeleton";
import { Progress } from "@/components/ui/progress";
import { Separator } from "@/components/ui/separator";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { SegmentedControl } from "@/components/ui/page-header";
import { ErrorState, EmptyState } from "@/components/ui/empty-state";
import { Badge } from "@/components/ui/badge";
import { Link } from "react-router-dom";
import { formatLatency } from "@/lib/format";

const formatPercent = (value: number): string => `${(value * 100).toFixed(1)}%`;


const ANALYTICS_RANGE_CACHE_KEY = "analytics:selected-range";

const getAnalyticsOverviewCacheKey = (range: AnalyticsRange): string => `analytics:overview:${range}`;

const getAnalyticsTrendCacheKey = (range: AnalyticsRange): string => `analytics:trend:${range}`;

const getAnalyticsBreakdownCacheKey = (range: AnalyticsRange, dimension: AnalyticsBreakdownDimension): string =>
  `analytics:breakdown:${range}:${dimension}`;

const RANGE_VALUES: AnalyticsRange[] = ["24h", "7d", "30d", "90d"];

const getInitialAnalyticsRange = (): AnalyticsRange => {
  const cachedRange = readScopedCache<AnalyticsRange>(ANALYTICS_RANGE_CACHE_KEY)?.data;

  return (cachedRange && RANGE_VALUES.includes(cachedRange)) ? cachedRange : "24h";
};

export function Analytics() {
  const { t } = useTranslation();
  const [range, setRange] = useState<AnalyticsRange>(getInitialAnalyticsRange);
  const { data: billingConfig } = useBillingConfig();
  const displayDecimals = billingConfig?.displayDecimals ?? 6;

  const RANGE_OPTIONS: Array<{ value: AnalyticsRange; label: string }> = [
    { value: "24h", label: t('analytics.range24h') },
    { value: "7d", label: t('analytics.range7d') },
    { value: "30d", label: t('analytics.range30d') },
    { value: "90d", label: t('analytics.range90d') },
  ];

  const BREAKDOWN_CHARTS: Array<{
    dimension: AnalyticsBreakdownDimension;
    title: string;
    description: string;
    barClassName: string;
    badgeClassName: string;
  }> = [
    {
      dimension: "model",
      title: t('analytics.modelRanking'),
      description: t('analytics.modelRankingDesc'),
      barClassName: "bg-primary",
      badgeClassName: "bg-primary/10 text-primary",
    },
    {
      dimension: "channel",
      title: t('analytics.channelRanking'),
      description: t('analytics.channelRankingDesc'),
      barClassName: "bg-primary",
      badgeClassName: "bg-primary/10 text-primary",
    },
    {
      dimension: "token",
      title: t('analytics.tokenRanking'),
      description: t('analytics.tokenRankingDesc'),
      barClassName: "bg-primary",
      badgeClassName: "bg-primary/10 text-primary",
    },
    {
      dimension: "provider",
      title: t('analytics.providerRanking'),
      description: t('analytics.providerRankingDesc'),
      barClassName: "bg-primary",
      badgeClassName: "bg-primary/10 text-primary",
    },
  ];

  const overviewCacheEntry = useMemo(
    () => readScopedCache<AnalyticsOverviewData>(getAnalyticsOverviewCacheKey(range)),
    [range],
  );
  const trendCacheEntry = useMemo(() => readScopedCache<AnalyticsTrendData>(getAnalyticsTrendCacheKey(range)), [range]);
  const tokenBreakdownCacheEntry = useMemo(
    () => readScopedCache<AnalyticsBreakdownData>(getAnalyticsBreakdownCacheKey(range, "token")),
    [range],
  );
  const channelBreakdownCacheEntry = useMemo(
    () => readScopedCache<AnalyticsBreakdownData>(getAnalyticsBreakdownCacheKey(range, "channel")),
    [range],
  );
  const modelBreakdownCacheEntry = useMemo(
    () => readScopedCache<AnalyticsBreakdownData>(getAnalyticsBreakdownCacheKey(range, "model")),
    [range],
  );
  const providerBreakdownCacheEntry = useMemo(
    () => readScopedCache<AnalyticsBreakdownData>(getAnalyticsBreakdownCacheKey(range, "provider")),
    [range],
  );

  useEffect(() => {
    writeScopedCache(ANALYTICS_RANGE_CACHE_KEY, range);
  }, [range]);

  const overviewQuery = useQuery({
    queryKey: ["analytics", "overview", range],
    queryFn: async () => {
      const response = await apiClient.getAnalyticsOverview(range);
      const data = response.data as AnalyticsOverviewData;
      writeScopedCache(getAnalyticsOverviewCacheKey(range), data);
      return data;
    },
    initialData: overviewCacheEntry?.data,
    initialDataUpdatedAt: overviewCacheEntry?.updatedAt,
    refetchInterval: 30_000,
  });

  const trendQuery = useQuery({
    queryKey: ["analytics", "trend", range],
    queryFn: async () => {
      const response = await apiClient.getAnalyticsTrend(range);
      const data = response.data as AnalyticsTrendData;
      writeScopedCache(getAnalyticsTrendCacheKey(range), data);
      return data;
    },
    initialData: trendCacheEntry?.data,
    initialDataUpdatedAt: trendCacheEntry?.updatedAt,
    refetchInterval: 30_000,
  });

  const tokenBreakdownQuery = useQuery({
    queryKey: ["analytics", "breakdown", range, "token"],
    queryFn: async () => {
      const response = await apiClient.getAnalyticsBreakdown(range, "token");
      const data = response.data as AnalyticsBreakdownData;
      writeScopedCache(getAnalyticsBreakdownCacheKey(range, "token"), data);
      return data;
    },
    initialData: tokenBreakdownCacheEntry?.data,
    initialDataUpdatedAt: tokenBreakdownCacheEntry?.updatedAt,
  });

  const channelBreakdownQuery = useQuery({
    queryKey: ["analytics", "breakdown", range, "channel"],
    queryFn: async () => {
      const response = await apiClient.getAnalyticsBreakdown(range, "channel");
      const data = response.data as AnalyticsBreakdownData;
      writeScopedCache(getAnalyticsBreakdownCacheKey(range, "channel"), data);
      return data;
    },
    initialData: channelBreakdownCacheEntry?.data,
    initialDataUpdatedAt: channelBreakdownCacheEntry?.updatedAt,
  });

  const modelBreakdownQuery = useQuery({
    queryKey: ["analytics", "breakdown", range, "model"],
    queryFn: async () => {
      const response = await apiClient.getAnalyticsBreakdown(range, "model");
      const data = response.data as AnalyticsBreakdownData;
      writeScopedCache(getAnalyticsBreakdownCacheKey(range, "model"), data);
      return data;
    },
    initialData: modelBreakdownCacheEntry?.data,
    initialDataUpdatedAt: modelBreakdownCacheEntry?.updatedAt,
  });

  const providerBreakdownQuery = useQuery({
    queryKey: ["analytics", "breakdown", range, "provider"],
    queryFn: async () => {
      const response = await apiClient.getAnalyticsBreakdown(range, "provider");
      const data = response.data as AnalyticsBreakdownData;
      writeScopedCache(getAnalyticsBreakdownCacheKey(range, "provider"), data);
      return data;
    },
    initialData: providerBreakdownCacheEntry?.data,
    initialDataUpdatedAt: providerBreakdownCacheEntry?.updatedAt,
  });

  const channelsQuery = useQuery({
    queryKey: ["inventory", "channels"],
    queryFn: async () => ((await apiClient.getChannels()).data || []) as Array<{ key: string; value: any }>,
  });
  const tokensQuery = useQuery({
    queryKey: ["inventory", "tokens"],
    queryFn: async () => ((await apiClient.getTokens()).data || []) as Array<{ key: string; value: any }>,
  });

  const inventory = useMemo(() => {
    const parse = (value: any) => {
      if (!value) return {};
      if (typeof value === "string") { try { return JSON.parse(value); } catch { return {}; } }
      return value;
    };
    const channels = channelsQuery.data || [];
    const models = new Set<string>();
    let enabledChannels = 0;
    for (const channel of channels) {
      const config = parse(channel.value);
      if (config.enabled !== false) enabledChannels += 1;
      for (const model of config.models || []) {
        if (model?.name && model.enabled !== false) models.add(model.name);
      }
    }
    return {
      channelCount: channels.length,
      enabledChannels,
      tokenCount: (tokensQuery.data || []).length,
      models: [...models].sort(),
      loading: channelsQuery.isLoading || tokensQuery.isLoading,
      online: !channelsQuery.isError && !tokensQuery.isError,
    };
  }, [channelsQuery.data, tokensQuery.data, channelsQuery.isLoading, tokensQuery.isLoading, channelsQuery.isError, tokensQuery.isError]);

  const breakdownDataMap: Record<AnalyticsBreakdownDimension, AnalyticsBreakdownData | undefined> = {
    token: tokenBreakdownQuery.data,
    channel: channelBreakdownQuery.data,
    model: modelBreakdownQuery.data,
    provider: providerBreakdownQuery.data,
  };

  const breakdownStateMap: Record<AnalyticsBreakdownDimension, { isLoading: boolean; isError: boolean }> = {
    token: { isLoading: tokenBreakdownQuery.isLoading, isError: tokenBreakdownQuery.isError },
    channel: { isLoading: channelBreakdownQuery.isLoading, isError: channelBreakdownQuery.isError },
    model: { isLoading: modelBreakdownQuery.isLoading, isError: modelBreakdownQuery.isError },
    provider: { isLoading: providerBreakdownQuery.isLoading, isError: providerBreakdownQuery.isError },
  };

  const isFetching =
    overviewQuery.isFetching ||
    trendQuery.isFetching ||
    tokenBreakdownQuery.isFetching ||
    channelBreakdownQuery.isFetching ||
    modelBreakdownQuery.isFetching ||
    providerBreakdownQuery.isFetching;

  const overview = overviewQuery.data;
  const trend = trendQuery.data;

  const handleRefresh = async () => {
    await Promise.all([
      overviewQuery.refetch(),
      trendQuery.refetch(),
      tokenBreakdownQuery.refetch(),
      channelBreakdownQuery.refetch(),
      modelBreakdownQuery.refetch(),
      providerBreakdownQuery.refetch(),
    ]);
  };

  return (
    <PageContainer
      title={t('analytics.title')}
      description={t('analytics.description')}
      actions={
        <div className="flex items-center gap-2">
<SegmentedControl ariaLabel="Time range" value={range} options={RANGE_OPTIONS} onChange={setRange} />
          <Button variant="outline" size="sm" onClick={handleRefresh} disabled={isFetching}>
            <RefreshCw className={cn("h-4 w-4", isFetching && "animate-spin")} />
          </Button>
        </div>
      }
    >
      <div className="space-y-6">
        <div className="flex flex-wrap items-center gap-3">
          <span className="text-xs text-muted-foreground">Updated {overviewQuery.dataUpdatedAt ? new Date(overviewQuery.dataUpdatedAt).toLocaleTimeString() : "—"} · auto-refresh 30s</span>
          <div className="ml-auto flex flex-wrap gap-3">
            <Button variant="outline" asChild><Link to="/channels/new">Add channel</Link></Button>
            <Button variant="outline" asChild><Link to="/tokens/new">Create token</Link></Button>
            <Button asChild><Link to="/api-test">Playground</Link></Button>
          </div>
        </div>
        {overviewQuery.isError && !overview && <ErrorState description="Could not load usage stats." onRetry={() => overviewQuery.refetch()} />}
        <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">
          <Card>
            <CardHeader className="pb-2">
              <CardDescription className="flex items-center gap-2"><LinkIcon className="h-3.5 w-3.5 text-primary" />Channels</CardDescription>
              <CardTitle className="tabular text-[28px] leading-9">{inventory.loading ? <Skeleton className="h-9 w-14" /> : inventory.channelCount}</CardTitle>
            </CardHeader>
            <CardContent className="text-sm text-muted-foreground">{inventory.enabledChannels} enabled</CardContent>
          </Card>
          <Card>
            <CardHeader className="pb-2">
              <CardDescription className="flex items-center gap-2"><Key className="h-3.5 w-3.5 text-primary" />Tokens</CardDescription>
              <CardTitle className="tabular text-[28px] leading-9">{inventory.loading ? <Skeleton className="h-9 w-14" /> : inventory.tokenCount}</CardTitle>
            </CardHeader>
            <CardContent className="text-sm text-muted-foreground">API keys issued</CardContent>
          </Card>
          <Card>
            <CardHeader className="pb-2">
              <CardDescription className="flex items-center gap-2"><Cpu className="h-3.5 w-3.5 text-primary" />Models</CardDescription>
              <CardTitle className="tabular text-[28px] leading-9">{inventory.loading ? <Skeleton className="h-9 w-14" /> : inventory.models.length}</CardTitle>
            </CardHeader>
            <CardContent className="truncate text-sm text-muted-foreground" title={inventory.models.join(", ")}>
              {inventory.models.slice(0, 3).join(", ") || "No models configured"}
            </CardContent>
          </Card>
          <Card>
            <CardHeader className="pb-2">
              <CardDescription className="flex items-center gap-2">
                <span className={`h-2 w-2 rounded-full ${inventory.online ? "bg-success" : "bg-destructive"}`} />
                Gateway status
              </CardDescription>
              <CardTitle className="tabular text-[28px] leading-9">{inventory.online ? "Online" : "Degraded"}</CardTitle>
            </CardHeader>
            <CardContent className="flex items-center justify-between gap-2 text-sm text-muted-foreground">
              <span className="truncate font-mono text-xs">{GATEWAY_BASE_URL}</span>
              <CopyButton text={GATEWAY_BASE_URL} title="Copy base URL" />
            </CardContent>
          </Card>
        </div>


        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-5">
          <Card className="">
            <CardHeader className="pb-3">
              <CardDescription>{t('analytics.totalRequests')}</CardDescription>
              <CardTitle className="tabular text-[28px] leading-9">{formatCompactNumber(overview?.totals.requests || 0)}</CardTitle>
            </CardHeader>
            <CardContent className="flex items-center justify-between text-sm text-muted-foreground">
              <span>{t('analytics.successCount', { count: formatCompactNumber(overview?.totals.successes || 0) })}</span>
              <Activity className="h-4 w-4 text-primary" />
            </CardContent>
          </Card>

          <Card className="">
            <CardHeader className="pb-3">
              <CardDescription>{t('analytics.successRate')}</CardDescription>
              <CardTitle className="tabular text-[28px] leading-9">{formatPercent(overview?.totals.successRate || 0)}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2 text-sm text-muted-foreground">
              <Progress value={(overview?.totals.successRate || 0) * 100} aria-label={t('analytics.successRate')} />
              <div className="flex items-center justify-between">
                <span>{t('analytics.failureCount', { count: formatCompactNumber(overview?.totals.failures || 0) })}</span>
                <ShieldCheck className="h-4 w-4 text-success" />
              </div>
            </CardContent>
          </Card>

          <Card className="">
            <CardHeader className="pb-3">
              <CardDescription>{t('analytics.inputTokens')}</CardDescription>
              <CardTitle className="tabular text-[28px] leading-9">{formatCompactNumber(overview?.totals.promptTokens || 0)}</CardTitle>
            </CardHeader>
            <CardContent className="flex items-center justify-between text-sm text-muted-foreground">
              <span>{t('analytics.totalTokensCount', { count: formatCompactNumber(overview?.totals.totalTokens || 0) })}</span>
              <DatabaseZap className="h-4 w-4 text-primary" />
            </CardContent>
          </Card>

          <Card className="">
            <CardHeader className="pb-3">
              <CardDescription>{t('analytics.outputTokens')}</CardDescription>
              <CardTitle className="tabular text-[28px] leading-9">{formatCompactNumber(overview?.totals.completionTokens || 0)}</CardTitle>
            </CardHeader>
            <CardContent className="flex items-center justify-between text-sm text-muted-foreground">
              <span>{formatCurrency(overview?.totals.totalCost || 0, displayDecimals)}</span>
              <CircleDollarSign className="h-4 w-4 text-warning" />
            </CardContent>
          </Card>

          <Card className="">
            <CardHeader className="pb-3">
              <CardDescription>{t('analytics.avgLatency')}</CardDescription>
              <CardTitle className="tabular text-[28px] leading-9">{formatLatency(overview?.totals.avgLatencyMs || 0)}</CardTitle>
            </CardHeader>
            <CardContent className="flex items-center justify-between text-sm text-muted-foreground">
              <span>{RANGE_OPTIONS.find((option) => option.value === range)?.label}</span>
              <Clock3 className="h-4 w-4 text-foreground0" />
            </CardContent>
          </Card>
        </div>

        <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">
          <Card className=""><CardHeader className="pb-2"><CardDescription>Cost split (input / output)</CardDescription>
            <CardTitle className="tabular text-[22px] leading-8">{formatCurrency(overview?.totals.inputCost || 0, displayDecimals)} / {formatCurrency(overview?.totals.outputCost || 0, displayDecimals)}</CardTitle></CardHeader>
            <CardContent className="text-sm text-muted-foreground">Total {formatCurrency(overview?.totals.totalCost || 0, displayDecimals)}</CardContent></Card>
          <Card className=""><CardHeader className="pb-2"><CardDescription>Cached tokens</CardDescription>
            <CardTitle className="tabular text-[22px] leading-8">{formatCompactNumber(overview?.totals.cachedTokens || 0)}</CardTitle></CardHeader>
            <CardContent className="space-y-2 text-sm text-muted-foreground"><Progress value={(overview?.totals.cacheHitRate || 0) * 100} aria-label="Cache hit rate" /><div>{formatPercent(overview?.totals.cacheHitRate || 0)} of input · write {formatCompactNumber(overview?.totals.cacheCreationTokens || 0)}</div></CardContent></Card>
          <Card className=""><CardHeader className="pb-2"><CardDescription>Cache cost / saved</CardDescription>
            <CardTitle className="tabular text-[22px] leading-8">{formatCurrency((overview?.totals.cacheCost || 0) + (overview?.totals.cacheCreationCost || 0), displayDecimals)}</CardTitle></CardHeader>
            <CardContent className="text-sm text-muted-foreground">Saved by cache {formatCurrency(overview?.totals.cacheSavings || 0, displayDecimals)} · {formatCompactNumber(overview?.totals.cacheHits || 0)} response-cache hits</CardContent></Card>
          <Card className=""><CardHeader className="pb-2"><CardDescription className="flex items-center gap-2">Unpriced requests {(overview?.totals.unpricedRequests || 0) > 0 && <Badge variant="warning">needs pricing</Badge>}</CardDescription>
            <CardTitle className="tabular text-[22px] leading-8">{formatCompactNumber(overview?.totals.unpricedRequests || 0)}</CardTitle></CardHeader>
            <CardContent className="text-sm text-muted-foreground">{(overview?.totals.unpricedRequests || 0) > 0 ? "Set model prices in Pricing — these cost $0" : "All successful requests priced"}</CardContent></Card>
        </div>

        {overview?.windows && (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            {([
              ["Today", overview.windows.today],
              ["Last 7 days", overview.windows.last7Days],
              ["Last 30 days", overview.windows.last30Days],
            ] as const).map(([label, windowTotals]) => (
              <Card key={label} className="">
                <CardHeader className="pb-2">
                  <CardDescription>{label}</CardDescription>
                  <CardTitle className="tabular text-[22px] leading-8">
                    {formatCompactNumber(windowTotals.requests)} requests
                  </CardTitle>
                </CardHeader>
                <CardContent className="text-sm text-muted-foreground">
                  {formatCompactNumber(windowTotals.successes)} successful ·{" "}
                  {formatCompactNumber(windowTotals.failures)} failed ·{" "}
                  {formatCompactNumber(windowTotals.totalTokens)} tokens
                </CardContent>
              </Card>
            ))}
          </div>
        )}

        {!trend || trend.points.length === 0 ? (
<Card><EmptyState title={t('analytics.noTrendData')} description={t('analytics.noTrendDataHint')} /></Card>
        ) : (
          <TrendBarChart points={trend.points} range={range} displayDecimals={displayDecimals} />
        )}

        <Separator />
        <Tabs defaultValue="model">
          <TabsList className="grid w-full grid-cols-4 sm:w-auto">
            {BREAKDOWN_CHARTS.map((chart) => (
              <TabsTrigger key={chart.dimension} value={chart.dimension} className="capitalize">
                {chart.dimension}
              </TabsTrigger>
            ))}
          </TabsList>
          {BREAKDOWN_CHARTS.map((chart) => (
            <TabsContent key={chart.dimension} value={chart.dimension}>
              <BreakdownChartCard
                title={chart.title}
                description={chart.description}
                items={breakdownDataMap[chart.dimension]?.items}
                isLoading={breakdownStateMap[chart.dimension].isLoading}
                isError={breakdownStateMap[chart.dimension].isError}
                barClassName={chart.barClassName}
                badgeClassName={chart.badgeClassName}
                displayDecimals={displayDecimals}
              />
            </TabsContent>
          ))}
        </Tabs>
      </div>
    </PageContainer>
  );
}
