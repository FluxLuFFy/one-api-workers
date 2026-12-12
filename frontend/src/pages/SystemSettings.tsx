import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Bot, Check, FileText, Shield, SlidersHorizontal } from "lucide-react";

import { apiClient } from "@/api/client";
import { Button } from "@/components/ui/button";
import { ButtonGroup } from "@/components/ui/button-group";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { useToast } from "@/components/ui/use-toast";
import { BILLING_CONFIG_QUERY_KEY } from "@/hooks/use-billing-config";
import { SYSTEM_CONFIG_QUERY_KEY, useSystemConfig } from "@/hooks/use-system-config";
import { PageContainer } from "@/components/ui/page-container";
import { Separator } from "@/components/ui/separator";
import {
  DEFAULT_SYSTEM_CONFIG,
  PRECISION_OPTIONS,
  clearTelegramSecurityVerification,
  isTelegramSecurityVerified,
  normalizeSystemConfig,
} from "@/lib/system-config";
import type { SystemConfig } from "@/types";
import { useTranslation } from "react-i18next";

const API_BASE_URL = import.meta.env.VITE_API_BASE_URL || "";
const AUTO_SAVE_DELAY_MS = 800;

type SaveSource = "auto" | "manual";
type SaveState = "idle" | "saving" | "saved" | "error";

const buildAbsoluteUrl = (pathname: string): string => {
  if (typeof window === "undefined") {
    return pathname;
  }

  const baseUrl = API_BASE_URL ? new URL(API_BASE_URL, window.location.origin) : new URL(window.location.origin);
  return new URL(pathname, baseUrl).toString();
};

const buildSystemConfigSignature = (config: SystemConfig): string => {
  return JSON.stringify(normalizeSystemConfig(config));
};

const formatSaveTime = (value: Date | null): string => {
  if (!value) {
    return "--:--:--";
  }

  const hours = String(value.getHours()).padStart(2, "0");
  const minutes = String(value.getMinutes()).padStart(2, "0");
  const seconds = String(value.getSeconds()).padStart(2, "0");
  return `${hours}:${minutes}:${seconds}`;
};


function GatewayFeaturesSection() {
  const { addToast } = useToast();
  const [features, setFeatures] = useState<any>(null);
  const [keywordDraft, setKeywordDraft] = useState<string | null>(null);
  const [modelDraft, setModelDraft] = useState<string | null>(null);
  const [ttlDraft, setTtlDraft] = useState<string | null>(null);
  const [capDraft, setCapDraft] = useState<string | null>(null);
  useEffect(() => {
    apiClient.getFeatures().then((r) => setFeatures(r.data)).catch(() => {});
  }, []);
  if (!features) return null;
  const save = async (next: any) => {
    setFeatures(next);
    try {
      const r = await apiClient.saveFeatures(next);
      setFeatures(r.data);
      addToast("Gateway features saved", "success");
    } catch { addToast("Failed to save gateway features", "error"); }
  };
  const parseList = (v: string) => v.split(",").map((x) => x.trim()).filter(Boolean);
  return (
    <div className="space-y-6">
    <section id="settings-cache" className="scroll-mt-24 space-y-4">
      <div><h3 className="text-base font-semibold">Response cache</h3>
      <p className="text-sm text-muted-foreground">Exact-match cache for non-streaming requests. Changes save immediately. TTL = time to live, in seconds.</p></div>
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="flex items-center justify-between gap-3 text-sm">Global response cache
          <Switch checked={features.cache.enabled} onCheckedChange={(v) => save({ ...features, cache: { ...features.cache, enabled: v } })} /></label>
        <label className="space-y-1.5 text-sm"><span className="text-muted-foreground">Cache TTL (seconds)</span>
          <Input type="number" min="0" value={ttlDraft ?? features.cache.ttlSeconds}
            onChange={(e) => { setTtlDraft(e.target.value); setFeatures({ ...features, cache: { ...features.cache, ttlSeconds: Number(e.target.value) || 0 } }); }}
            onBlur={() => { setTtlDraft(null); save(features); }} /></label>
      </div>
    </section>
    <div className="h-px bg-border" />
    <section id="settings-guardrails" className="scroll-mt-24 space-y-4">
      <div><h3 className="text-base font-semibold">Guardrails</h3>
      <p className="text-sm text-muted-foreground">PII/secret scrubbing, blocked keywords and models, and an output cap. Changes save immediately.</p></div>
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="flex items-center justify-between gap-3 text-sm">Scrub PII / secrets from prompts
          <Switch checked={features.guardrails.scrubPii} onCheckedChange={(v) => save({ ...features, guardrails: { ...features.guardrails, scrubPii: v } })} /></label>
        <label className="space-y-1.5 text-sm"><span className="text-muted-foreground">Max output tokens (0 = no cap)</span>
          <Input type="number" min="0" value={capDraft ?? features.guardrails.maxOutputTokens}
            onChange={(e) => { setCapDraft(e.target.value); setFeatures({ ...features, guardrails: { ...features.guardrails, maxOutputTokens: Number(e.target.value) || 0 } }); }}
            onBlur={() => { setCapDraft(null); save(features); }} /></label>
        <label className="space-y-1.5 text-sm"><span className="text-muted-foreground">Blocked keywords (comma separated)</span>
          <Input value={keywordDraft ?? features.guardrails.blockedKeywords.join(", ")}
            onChange={(e) => { setKeywordDraft(e.target.value); setFeatures({ ...features, guardrails: { ...features.guardrails, blockedKeywords: parseList(e.target.value) } }); }}
            onBlur={() => { setKeywordDraft(null); save(features); }} /></label>
        <label className="space-y-1.5 text-sm"><span className="text-muted-foreground">Blocked models (comma separated)</span>
          <Input value={modelDraft ?? features.guardrails.blockedModels.join(", ")}
            onChange={(e) => { setModelDraft(e.target.value); setFeatures({ ...features, guardrails: { ...features.guardrails, blockedModels: parseList(e.target.value) } }); }}
            onBlur={() => { setModelDraft(null); save(features); }} /></label>
      </div>
    </section>
    </div>
  );
}

function DangerClearCache() {
  const { addToast } = useToast();
  const [typed, setTyped] = useState("");
  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
      <label className="space-y-1.5 text-sm">
        <span className="font-medium">Type CLEAR to confirm</span>
        <Input value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="CLEAR" className="sm:w-48" />
      </label>
      <Button variant="destructive" disabled={typed !== "CLEAR"} onClick={() => {
        Object.keys(localStorage).filter((k) => k !== "theme").forEach((k) => localStorage.removeItem(k));
        setTyped(""); addToast("Console cache cleared on this device", "success");
      }}>Clear console cache</Button>
    </div>
  );
}

export function SystemSettings() {
  const { t } = useTranslation();
  const [systemConfig, setSystemConfig] = useState(DEFAULT_SYSTEM_CONFIG);
  const [saveState, setSaveState] = useState<SaveState>("idle");
  const [lastSavedAt, setLastSavedAt] = useState<Date | null>(null);

  const { addToast } = useToast();
  const queryClient = useQueryClient();
  const systemConfigQuery = useSystemConfig();
  const autoSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hasHydratedRef = useRef(false);
  const lastSavedSignatureRef = useRef(buildSystemConfigSignature(DEFAULT_SYSTEM_CONFIG));
  const currentSignatureRef = useRef(buildSystemConfigSignature(DEFAULT_SYSTEM_CONFIG));

  const normalizedSystemConfig = useMemo(() => normalizeSystemConfig(systemConfig), [systemConfig]);
  const currentSignature = useMemo(() => buildSystemConfigSignature(normalizedSystemConfig), [normalizedSystemConfig]);

  useEffect(() => {
    currentSignatureRef.current = currentSignature;
  }, [currentSignature]);

  useEffect(() => {
    if (!systemConfigQuery.isFetched || !systemConfigQuery.data || hasHydratedRef.current) {
      return;
    }

    const normalized = normalizeSystemConfig(systemConfigQuery.data);
    lastSavedSignatureRef.current = buildSystemConfigSignature(normalized);
    hasHydratedRef.current = true;
    setSaveState("idle");
    setLastSavedAt(new Date());
    setSystemConfig(normalized);
  }, [systemConfigQuery.data, systemConfigQuery.isFetched]);

  const saveSystemConfigMutation = useMutation({
    mutationFn: async ({ config }: { config: SystemConfig; source: SaveSource; signature: string }) =>
      apiClient.saveSystemConfig(config),
    onMutate: ({ source }) => {
      if (autoSaveTimerRef.current) {
        clearTimeout(autoSaveTimerRef.current);
        autoSaveTimerRef.current = null;
      }

      if (source === "auto") {
        setSaveState("saving");
      }
    },
    onSuccess: (response, variables) => {
      const savedConfig = normalizeSystemConfig((response.data as SystemConfig | undefined) ?? variables.config);
      const savedSignature = buildSystemConfigSignature(savedConfig);

      lastSavedSignatureRef.current = savedSignature;
      queryClient.setQueryData(SYSTEM_CONFIG_QUERY_KEY, savedConfig);
      queryClient.setQueryData(BILLING_CONFIG_QUERY_KEY, {
        displayDecimals: savedConfig.displayDecimals,
      });

      if (variables.signature === currentSignatureRef.current) {
        setSystemConfig(savedConfig);
      }

      setSaveState("saved");
      setLastSavedAt(new Date());

      if (variables.source === "manual") {
        addToast(t('settings.configSaved'), "success");
      }
    },
    onError: (error: Error, variables) => {
      setSaveState("error");
      if (variables.source === "manual") {
        addToast(t('common.saveFailed', { message: error.message }), "error");
      }
    },
  });

  const telegramTestMutation = useMutation({
    mutationFn: async () =>
      apiClient.sendTelegramTestMessage({
        telegramBotToken: normalizedSystemConfig.adminSecurity.telegramBotToken,
        telegramChatId: normalizedSystemConfig.adminSecurity.telegramChatId,
      }),
    onSuccess: (response) => {
      const verification = response.data;
      setSystemConfig((current) => ({
        ...current,
        adminSecurity: {
          ...current.adminSecurity,
          verifiedFingerprint: verification?.verifiedFingerprint || "",
          verifiedAt: verification?.verifiedAt || null,
        },
      }));
      addToast(t('settings.testMessageSent'), "success");
    },
    onError: (error: Error) => {
      addToast(t('settings.testFailed', { message: error.message }), "error");
    },
  });

  useEffect(() => {
    if (!hasHydratedRef.current) {
      return;
    }

    if (saveSystemConfigMutation.isPending) {
      return;
    }

    if (currentSignature === lastSavedSignatureRef.current) {
      if (saveState === "saving") {
        setSaveState("saved");
      }
      return;
    }

    autoSaveTimerRef.current = setTimeout(() => {
      saveSystemConfigMutation.mutate({
        config: normalizedSystemConfig,
        source: "auto",
        signature: currentSignature,
      });
    }, AUTO_SAVE_DELAY_MS);

    return () => {
      if (autoSaveTimerRef.current) {
        clearTimeout(autoSaveTimerRef.current);
        autoSaveTimerRef.current = null;
      }
    };
  }, [currentSignature, normalizedSystemConfig, saveState, saveSystemConfigMutation]);

  const docsLinks = useMemo(
    () => [
      { label: "Swagger UI", href: buildAbsoluteUrl("/api/docs") },
      { label: "ReDoc", href: buildAbsoluteUrl("/api/redocs") },
      { label: "OpenAPI JSON", href: buildAbsoluteUrl("/api/openapi.json") },
    ],
    [],
  );

  const telegramConfigComplete =
    normalizedSystemConfig.adminSecurity.telegramBotToken.trim().length > 0 &&
    normalizedSystemConfig.adminSecurity.telegramChatId.trim().length > 0;
  const telegramSecurityVerified = isTelegramSecurityVerified(normalizedSystemConfig.adminSecurity);

  const saveHint = (() => {
    switch (saveState) {
      case "saving":
        return t('common.autoSaving');
      case "error":
        return t('common.autoSaveFailed');
      default:
        return t('common.savedAt', { time: formatSaveTime(lastSavedAt) });
    }
  })();

  const updateTelegramField = (field: "telegramBotToken" | "telegramChatId", value: string) => {
    setSystemConfig((current) => {
      const previousValue = current.adminSecurity[field];
      if (previousValue === value) {
        return current;
      }

      return {
        ...current,
        adminSecurity: clearTelegramSecurityVerification({
          ...current.adminSecurity,
          [field]: value,
        }),
      };
    });
  };

  const handleManualSave = () => {
    if (autoSaveTimerRef.current) {
      clearTimeout(autoSaveTimerRef.current);
      autoSaveTimerRef.current = null;
    }

    saveSystemConfigMutation.mutate({
      config: normalizedSystemConfig,
      source: "manual",
      signature: currentSignature,
    });
  };

  return (
    <PageContainer
      title={t('settings.title')}
      description={t('settings.description')}
      actions={
        <div className="flex items-center gap-3">
          <span className="text-xs text-muted-foreground">{saveHint}</span>
          <Button
            size="sm"
            onClick={handleManualSave}
            disabled={saveSystemConfigMutation.isPending || systemConfigQuery.isLoading}
          >
            <Check className="mr-1 h-4 w-4" />
            {t('common.save')}
          </Button>
        </div>
      }
    >
      <nav aria-label="Settings sections" className="mb-4 flex flex-wrap gap-2">
        {[["General", "settings-general"], ["Response cache", "settings-cache"], ["Guardrails", "settings-guardrails"], ["Alerts & webhooks", "settings-alerts"], ["Danger zone", "settings-danger"]].map(([label, id]) => (
          <a key={id} href={`#${id}`} className={label === "Danger zone"
            ? "rounded-full bg-error-tint px-3 py-1.5 text-sm font-medium text-destructive"
            : "rounded-full bg-surface-2 px-3 py-1.5 text-sm font-medium text-muted-foreground hover:text-foreground"}>{label}</a>
        ))}
        <span aria-live="polite" className="ml-auto flex items-center gap-2 text-xs text-muted-foreground">
          {currentSignature !== lastSavedSignatureRef.current && <><span className="h-2 w-2 rounded-full bg-warning" /> Unsaved changes</>}
        </span>
      </nav>
      <Card className="space-y-6 p-6">
        <section id="settings-general" className="scroll-mt-24 space-y-1">
          <h3 className="text-base font-semibold">General</h3>
          <p className="text-sm text-muted-foreground">Admin security, display precision, and API docs. Saves automatically.</p>
        </section>
        <section className="space-y-4">
          <div className="flex items-start gap-3">
            <div className="mt-0.5 rounded-lg bg-muted-foreground/10 p-2 text-muted-foreground">
              <Shield className="h-4 w-4" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <h3 className="font-semibold tracking-tight">{t('settings.telegramSecurity')}</h3>
                  {!normalizedSystemConfig.adminSecurity.enabled && telegramConfigComplete ? (
                    <p className="text-sm text-warning dark:text-warning">
                      {t('settings.telegramNeedTest')}
                    </p>
                  ) : telegramSecurityVerified ? (
                    <p className="text-sm text-success text-success">{t('settings.telegramVerified')}</p>
                  ) : (
                    <p className="text-sm text-muted-foreground">{t('settings.telegramNotVerified')}</p>
                  )}
                </div>
                <Switch
                  checked={normalizedSystemConfig.adminSecurity.enabled}
                  disabled={!telegramConfigComplete || !telegramSecurityVerified}
                  onCheckedChange={(checked) =>
                    setSystemConfig((current) => ({
                      ...current,
                      adminSecurity: {
                        ...current.adminSecurity,
                        enabled: checked,
                      },
                    }))
                  }
                />
              </div>
            </div>
          </div>

          <div className="grid gap-4 md:grid-cols-2">
            <div className="space-y-2">
              <label className="text-sm font-medium text-foreground" htmlFor="telegramBotToken">
                Bot Token
              </label>
              <Input
                id="telegramBotToken"
                type="password"
                placeholder="123456789:AA..."
                autoComplete="new-password"
                value={normalizedSystemConfig.adminSecurity.telegramBotToken}
                onChange={(event) => updateTelegramField("telegramBotToken", event.target.value)}
              />
            </div>

            <div className="space-y-2">
              <label className="text-sm font-medium text-foreground" htmlFor="telegramChatId">
                Chat ID
              </label>
              <Input
                id="telegramChatId"
                placeholder="-1001234567890"
                value={normalizedSystemConfig.adminSecurity.telegramChatId}
                onChange={(event) => updateTelegramField("telegramChatId", event.target.value)}
              />
            </div>
          </div>

          <div className="rounded-md border bg-muted/50 p-4">
            <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
              <div className="space-y-1">
                <div className="flex items-center gap-2 text-sm font-medium">
                  <Bot className="h-4 w-4" />
                  {t('settings.sendTestMessage')}
                </div>
                <p className="text-xs text-muted-foreground/60">
                  {!telegramConfigComplete
                    ? t('settings.fillBotTokenFirst')
                    : telegramSecurityVerified
                      ? t('settings.lastVerified', { time: normalizedSystemConfig.adminSecurity.verifiedAt || "--" })
                      : t('settings.testUnlockHint')}
                </p>
              </div>

              <Button
                type="button"
                variant="outline"
                onClick={() => telegramTestMutation.mutate()}
                disabled={telegramTestMutation.isPending || !telegramConfigComplete}
              >
                {telegramTestMutation.isPending ? t('settings.sendTestMessageSending') : t('settings.sendTestMessage')}
              </Button>
            </div>
          </div>
        </section>

        <div className="h-px bg-border" />

        <Separator />
        <section className="flex items-center gap-3">
          <div className="flex items-start gap-3">
            <div className="mt-0.5 rounded-lg bg-muted-foreground/10 p-2 text-muted-foreground">
              <SlidersHorizontal className="h-4 w-4" />
            </div>
            <div className="min-w-0 flex-1">
              <h3 className="font-semibold tracking-tight">{t('settings.displayPrecision')}</h3>
              <p className="text-sm text-muted-foreground">
                {t('settings.displayPrecisionDesc', {
                  decimals: normalizedSystemConfig.displayDecimals,
                  example: (0.123456789).toFixed(normalizedSystemConfig.displayDecimals),
                })}
              </p>
            </div>
          </div>
          <div className="flex-1" />
          <ButtonGroup
            aria-label={t('settings.displayPrecision')}
            value={normalizedSystemConfig.displayDecimals}
            options={PRECISION_OPTIONS}
            onValueChange={(value) =>
              setSystemConfig((current) => ({
                ...current,
                displayDecimals: value,
              }))
            }
          />
        </section>

        <div className="h-px bg-border" />

        <section className="space-y-4">
          <div className="flex items-start gap-3">
            <div className="mt-0.5 rounded-lg bg-muted-foreground/10 p-2 text-muted-foreground">
              <FileText className="h-4 w-4" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <h3 className="font-semibold tracking-tight">{t('settings.apiDocs')}</h3>
                  <p className="text-sm text-muted-foreground">
                    {t('settings.apiDocsDesc')}
                  </p>
                </div>
                <Switch
                  checked={normalizedSystemConfig.apiDocs.enabled}
                  onCheckedChange={(checked) =>
                    setSystemConfig((current) => ({
                      ...current,
                      apiDocs: {
                        ...current.apiDocs,
                        enabled: checked,
                      },
                    }))
                  }
                />
              </div>
            </div>
          </div>

          {normalizedSystemConfig.apiDocs.enabled ? (
            <div className="grid gap-3 lg:grid-cols-3">
              {docsLinks.map((item) => (
                <div
                  key={item.href}
                  className="flex flex-col gap-3 rounded-md border px-4 py-3 md:flex-row md:items-center md:justify-between"
                >
                  <div className="min-w-0">
                    <div className="text-sm font-medium">{item.label}</div>
                    <div className="mt-1 break-all font-mono text-xs text-muted-foreground">{item.href}</div>
                  </div>
                  <Button asChild variant="outline" className="h-8 px-3">
                    <a href={item.href} target="_blank" rel="noreferrer">
                      {t('common.open')}
                    </a>
                  </Button>
                </div>
              ))}
            </div>
          ) : null}
        </section>

        <div className="h-px bg-border" />
        <GatewayFeaturesSection />
        <div className="h-px bg-border" />
        <section id="settings-alerts" className="scroll-mt-24 space-y-3">
          <h3 className="text-base font-semibold">Alerts &amp; webhooks</h3>
          <p className="text-sm text-muted-foreground">
            Budget alerts fire at 80% and 100% of a token&apos;s daily/monthly cap to that token&apos;s alert webhook URL
            (set per token under Tokens → Rate limits &amp; budgets). Telegram login verification alerts are configured
            in General above — use “Send test message” there to check delivery.
          </p>
          <Button variant="outline" asChild><a href="/tokens">Open token budgets &amp; webhooks</a></Button>
        </section>
        <div className="h-px bg-border" />
        <section id="settings-danger" className="scroll-mt-24 space-y-3 rounded-xl border border-destructive/40 bg-error-tint p-5">
          <h3 className="text-base font-semibold text-destructive">Danger zone</h3>
          <p className="text-sm text-muted-foreground">
            Clearing the console cache removes locally cached stats and preferences on this device only — channels,
            tokens, and pricing on the server are untouched. Deleting channels or tokens happens on their own pages,
            each with a confirmation naming the object.
          </p>
          <DangerClearCache />
        </section>
      </Card>
    </PageContainer>
  );
}
