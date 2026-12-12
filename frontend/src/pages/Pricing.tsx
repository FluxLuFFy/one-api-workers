import { useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiClient } from "@/api/client";
import { Channel, PricingBillingMode, PricingConfig, PricingModel, Token } from "@/types";
import { MultiSelectAutoCompleteInput, type AutoCompleteOption } from "@/components/ui/autocomplete";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/components/ui/use-toast";
import {
  getChannelModels,
  isChannelEnabled,
  isChannelModelEnabled,
  parseChannelConfig,
  parseTokenConfig,
} from "@/lib/channel-models";
import { cn } from "@/lib/utils";
import { Check, FileJson, FileText, RefreshCw, Search } from "lucide-react";
import { PageContainer } from "@/components/ui/page-container";
import { Skeleton } from "@/components/ui/skeleton";
import { useTranslation } from "react-i18next";
import i18n from "@/i18n";

type EditMode = "cards" | "json";
type PricingField = "input" | "output" | "cache" | "cacheCreation";
type PricingRow = {
  model: string;
  billingMode: PricingBillingMode;
  input: number;
  output: number;
  cache: number;
  cacheCreation: number;
  source?: "manual" | "auto";
  legacyRequest: number;
};
type ChannelRef = {
  key: string;
  label: string;
  type: string;
  weight: number;
  keywords: string[];
};
type TokenRef = {
  key: string;
  label: string;
  keywords: string[];
};

const PRICING_DECIMALS = 6;
const PRICING_INPUT_STEP = "0.000001";
const AUTO_SAVE_DELAY_MS = 800;
const VOLUME_ESTIMATE_INPUT_WEIGHT = 3;
const VOLUME_ESTIMATE_OUTPUT_WEIGHT = 1;
type SaveSource = "auto" | "manual";
type SaveState = "idle" | "saving" | "saved" | "error" | "invalid";
type BuildPricingRowsOptions = {
  sortConfiguredFirst?: boolean;
};

const normalizePricingNumber = (value: unknown, fallback = 0): number => {
  const parsed =
    typeof value === "number" && Number.isFinite(value)
      ? value
      : typeof value === "string" && value.trim().length > 0
        ? Number(value)
        : fallback;

  if (!Number.isFinite(parsed)) {
    return fallback;
  }

  return Number(parsed.toFixed(PRICING_DECIMALS));
};

const normalizePricingBillingMode = (value: unknown): PricingBillingMode | undefined => {
  if (value === "volume" || value === "request") {
    return value;
  }

  return undefined;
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

const normalizePricingEntry = (pricing?: Partial<PricingModel> | null): PricingRow => {
  const input = normalizePricingNumber(pricing?.input, 0);
  const output = normalizePricingNumber(pricing?.output, 0);
  const cache = normalizePricingNumber(pricing?.cache, 0);
  const cacheCreation = normalizePricingNumber(pricing?.cacheCreation, 0);
  const legacyRequest = normalizePricingNumber(pricing?.request, 0);
  const billingMode = normalizePricingBillingMode(pricing?.billingMode);
  const hasVisiblePricing = input > 0 || output > 0 || cache > 0 || cacheCreation > 0;

  if (!billingMode && legacyRequest > 0 && !hasVisiblePricing) {
    return {
      model: "",
      billingMode: "request",
      input: legacyRequest,
      output: 0,
      cache: 0,
      cacheCreation: 0,
      legacyRequest: 0,
    };
  }

  return {
    model: "",
    billingMode: billingMode || "volume",
    input,
    output,
    cache,
    cacheCreation,
    source: pricing?.source,
    legacyRequest: billingMode ? 0 : legacyRequest,
  };
};

const normalizeChannelPriority = (value: unknown): number => {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return 0;
  }

  return Math.max(0, Math.trunc(value));
};

const sanitizePricingEntry = (pricing: PricingRow): Partial<PricingModel> | null => {
  const normalized = {
    billingMode: pricing.billingMode,
    input: normalizePricingNumber(pricing.input, 0),
    output: normalizePricingNumber(pricing.output, 0),
    cache: normalizePricingNumber(pricing.cache, 0),
    cacheCreation: normalizePricingNumber(pricing.cacheCreation, 0),
    legacyRequest: normalizePricingNumber(pricing.legacyRequest, 0),
  };

  const filtered: Partial<PricingModel> = {};
  const hasVisiblePricing = normalized.input > 0 || normalized.output > 0 || normalized.cache > 0 || normalized.cacheCreation > 0;
  const shouldPreserveLegacyRequest = normalized.legacyRequest > 0;
  const isRequestMode = normalized.billingMode === "request";

  if (normalized.input > 0) {
    filtered.input = normalized.input;
  }

  if (normalized.output > 0) {
    filtered.output = normalized.output;
  }

  if (normalized.cache > 0) {
    filtered.cache = normalized.cache;
  }
  if (normalized.cacheCreation > 0) {
    filtered.cacheCreation = normalized.cacheCreation;
  }
  if (pricing.source) filtered.source = pricing.source;

  if (shouldPreserveLegacyRequest) {
    filtered.request = normalized.legacyRequest;
  } else if (isRequestMode || hasVisiblePricing) {
    filtered.billingMode = normalized.billingMode;
  }

  return Object.keys(filtered).length > 0 ? filtered : null;
};

const normalizePricingConfig = (config?: PricingConfig | null): PricingConfig => {
  if (!config) {
    return {};
  }

  return Object.fromEntries(
    Object.entries(config)
      .map(([model, pricing]) => {
        const normalizedModel = model.trim();
        if (!normalizedModel) {
          return null;
        }

        const sanitized = sanitizePricingEntry({
          ...normalizePricingEntry(pricing),
          model: normalizedModel,
        });

        if (!sanitized) {
          return null;
        }

        return [normalizedModel, sanitized] as const;
      })
      .filter((entry): entry is readonly [string, Partial<PricingModel>] => entry !== null),
  );
};

const createDefaultPricingRow = (model: string, pricing?: Partial<PricingModel> | null): PricingRow => {
  const normalized = normalizePricingEntry(pricing);
  return {
    model,
    billingMode: normalized.billingMode,
    input: normalized.input,
    output: normalized.output,
    cache: normalized.cache,
    cacheCreation: normalized.cacheCreation,
    source: normalized.source,
    legacyRequest: normalized.legacyRequest,
  };
};

const calculateEstimatedPricingCost = (
  pricing: Pick<PricingRow, "billingMode" | "input" | "output" | "cache" | "cacheCreation">,
): number => {
  if (pricing.billingMode === "request") {
    return normalizePricingNumber(pricing.input + pricing.output + pricing.cache + pricing.cacheCreation, 0);
  }

  const blendedRate =
    (pricing.input * VOLUME_ESTIMATE_INPUT_WEIGHT + pricing.output * VOLUME_ESTIMATE_OUTPUT_WEIGHT) /
    (VOLUME_ESTIMATE_INPUT_WEIGHT + VOLUME_ESTIMATE_OUTPUT_WEIGHT);

  return normalizePricingNumber(blendedRate, 0);
};

const formatEstimatedPricingCost = (
  pricing: Pick<PricingRow, "billingMode" | "input" | "output" | "cache" | "cacheCreation">,
): string => {
  const exampleCost = pricing.billingMode === "request"
    ? calculateEstimatedPricingCost(pricing)
    : (1000 * pricing.input + 500 * pricing.cache + 500 * pricing.output) / 1_000_000;
  const estimatedCost = exampleCost.toFixed(PRICING_DECIMALS);
  const unitLabel = pricing.billingMode === "request"
    ? i18n.t('pricing.estimatedCostRequest', { cost: estimatedCost })
    : i18n.t('pricing.estimatedCostVolume', { cost: estimatedCost });

  return unitLabel;
};

const buildModelChannelMap = (channels: Channel[]): Map<string, ChannelRef[]> => {
  const channelMap = new Map<string, ChannelRef[]>();

  channels.forEach((channel) => {
    const config = parseChannelConfig(channel);
    if (!isChannelEnabled(config)) {
      return;
    }

    const label = config.name?.trim() || channel.key;
    const type = config.type?.trim() || "";
    const weight = normalizeChannelPriority(config.weight);
    const channelRef: ChannelRef = {
      key: channel.key,
      label,
      type,
      weight,
      keywords: [channel.key, label, type, String(weight)].filter(Boolean),
    };

    getChannelModels(config)
      .filter((model) => isChannelModelEnabled(model))
      .forEach((model) => {
        const next = [...(channelMap.get(model.name) || [])];
        if (!next.some((item) => item.key === channel.key)) {
          next.push(channelRef);
          next.sort((left, right) => {
            if (left.weight !== right.weight) {
              return right.weight - left.weight;
            }

            return left.label.localeCompare(right.label, "zh-CN");
          });
          channelMap.set(model.name, next);
        }
      });
  });

  return channelMap;
};

const buildModelTokenMap = (tokens: Token[], modelChannelMap: Map<string, ChannelRef[]>): Map<string, TokenRef[]> => {
  const tokenMap = new Map<string, TokenRef[]>();

  tokens.forEach((token) => {
    const config = parseTokenConfig(token);
    const allowedChannelKeys = (config.channel_keys || []).filter(Boolean);
    const allowedSet = new Set(allowedChannelKeys);
    const label = config.name?.trim() || token.key;
    const tokenRef: TokenRef = {
      key: token.key,
      label,
      keywords: [token.key, label, ...allowedChannelKeys].filter(Boolean),
    };

    modelChannelMap.forEach((channels, model) => {
      if (channels.length === 0) {
        return;
      }

      const canAccess = allowedSet.size === 0 ? true : channels.some((channel) => allowedSet.has(channel.key));

      if (!canAccess) {
        return;
      }

      const next = [...(tokenMap.get(model) || [])];
      if (!next.some((item) => item.key === token.key)) {
        next.push(tokenRef);
        next.sort((left, right) => left.label.localeCompare(right.label, "zh-CN"));
        tokenMap.set(model, next);
      }
    });
  });

  return tokenMap;
};

const buildPricingRows = (
  modelChannelMap: Map<string, ChannelRef[]>,
  config: PricingConfig,
  options: BuildPricingRowsOptions = {},
): PricingRow[] => {
  const { sortConfiguredFirst = true } = options;
  const systemModels = Array.from(modelChannelMap.keys());
  const storedModels = Object.keys(config);
  const modelNames = Array.from(new Set([...systemModels, ...storedModels]));
  const configuredModels = new Set(storedModels);

  return modelNames
    .sort((left, right) => {
      if (sortConfiguredFirst) {
        const leftConfigured = configuredModels.has(left);
        const rightConfigured = configuredModels.has(right);
        if (leftConfigured !== rightConfigured) {
          return leftConfigured ? -1 : 1;
        }
      }

      const leftIsSystem = modelChannelMap.has(left);
      const rightIsSystem = modelChannelMap.has(right);
      if (leftIsSystem !== rightIsSystem) {
        return leftIsSystem ? -1 : 1;
      }
      return left.localeCompare(right, "zh-CN");
    })
    .map((model) => createDefaultPricingRow(model, config[model]));
};

const isCustomPricingRow = (row: PricingRow): boolean => {
  return row.billingMode === "request" || row.input > 0 || row.output > 0 || row.cache > 0 || row.cacheCreation > 0 || row.legacyRequest > 0;
};

type MultiSelectAutocompleteFieldProps = {
  label: string;
  placeholder: string;
  selectedValues: string[];
  onChange: (values: string[]) => void;
  options: AutoCompleteOption[];
  emptyText: string;
};

function MultiSelectAutocompleteField({
  label,
  placeholder,
  selectedValues,
  onChange,
  options,
  emptyText,
}: MultiSelectAutocompleteFieldProps) {
  const { t } = useTranslation();

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <Label className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{label}</Label>
        {selectedValues.length > 0 && (
          <button
            type="button"
            onClick={() => onChange([])}
            className="text-xs text-muted-foreground hover:text-foreground"
          >
            {t('common.clearAll')}
          </button>
        )}
      </div>

      <MultiSelectAutoCompleteInput
        values={selectedValues}
        onChange={onChange}
        options={options}
        placeholder={placeholder}
        emptyText={emptyText}
        inputClassName="h-10"
        maxOptions={8}
      />
    </div>
  );
}

type ChannelBadgesProps = {
  channels: ChannelRef[];
  emptyText: string;
};

function ChannelBadges({ channels, emptyText }: ChannelBadgesProps) {
  if (channels.length === 0) {
    return <span className="text-xs text-muted-foreground">{emptyText}</span>;
  }

  return (
    <div className="flex flex-wrap gap-2">
      {channels.map((channel) => (
        <div key={channel.key} className="border border-accent flex rounded-sm">
          <span className="text-xs px-1.5 py-0.5 bg-accent text-muted-foreground border-r border-accent">
            {channel.label}
          </span>
          <span className="text-xs px-1.5 py-0.5 text-muted-foreground/60">{channel.weight}</span>
        </div>
      ))}
    </div>
  );
}

function PricingNumberInput({ value, onCommit, className, placeholder }: {
  value: number; onCommit: (v: string) => void; className?: string; placeholder?: string;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const shown = draft ?? (value === 0 ? "" : String(value));
  return (
    <Input type="number" min="0" step={PRICING_INPUT_STEP} value={shown} placeholder={placeholder}
      className={className}
      onFocus={() => setDraft(value === 0 ? "" : String(value))}
      onChange={(e) => { setDraft(e.target.value); onCommit(e.target.value); }}
      onBlur={() => setDraft(null)} />
  );
}

export function Pricing() {
  const { t } = useTranslation();
  const [editMode, setEditMode] = useState<EditMode>("cards");
  const [jsonValue, setJsonValue] = useState("");
  const [pricingRows, setPricingRows] = useState<PricingRow[]>([]);
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedChannels, setSelectedChannels] = useState<string[]>([]);
  const [selectedTokens, setSelectedTokens] = useState<string[]>([]);
  const [selectedBillingModes, setSelectedBillingModes] = useState<string[]>([]);
  const [saveState, setSaveState] = useState<SaveState>("idle");
  const [lastSavedAt, setLastSavedAt] = useState<Date | null>(null);
  const [syncDiff, setSyncDiff] = useState<Array<{model:string;matchedKey:string|null;proposed:Partial<PricingModel>|null;action:string}> | null>(null);
  const [syncBusy, setSyncBusy] = useState(false);
  const [calc, setCalc] = useState({ model: "", input: 1000, cached: 500, output: 500 });
  const runSyncPreview = async () => {
    setSyncBusy(true);
    try {
      const res = await apiClient.pricingSyncPreview(pricingRows.map((r) => r.model));
      setSyncDiff((res.data as { diff: typeof syncDiff })?.diff ?? []);
    } catch { addToast("Price sync preview failed", "error"); }
    setSyncBusy(false);
  };
  const applySync = async () => {
    if (!syncDiff) return;
    setSyncBusy(true);
    try {
      const entries = syncDiff.filter((d) => d.proposed && (d.action === "add-auto" || d.action === "update-auto"))
        .map((d) => ({ model: d.model, pricing: d.proposed }));
      const res = await apiClient.pricingSyncApply(entries);
      addToast(`Auto prices applied: ${(res.data as {applied:number})?.applied ?? 0} (manual prices kept)`, "success");
      setSyncDiff(null);
      await pricingQuery.refetch();
    } catch { addToast("Price sync apply failed", "error"); }
    setSyncBusy(false);
  };

  const deferredSearchQuery = useDeferredValue(searchQuery);
  const { addToast } = useToast();
  const queryClient = useQueryClient();
  const autoSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hasHydratedRef = useRef(false);
  const lastSavedSignatureRef = useRef(JSON.stringify({}));
  const skipNextPricingSyncRef = useRef(false);

  const FIELD_META: Array<{
    key: PricingField;
    label: string;
    placeholder: string;
  }> = [
    { key: "input", label: "Input $/1M", placeholder: "0.000000" },
    { key: "output", label: "Output $/1M", placeholder: "0.000000" },
    { key: "cache", label: "Cache read $/1M", placeholder: "0.000000" },
    { key: "cacheCreation", label: "Cache write $/1M", placeholder: "0.000000" },
  ];

  const BILLING_MODE_OPTIONS = useMemo<Array<{
    value: PricingBillingMode;
    label: string;
    description: string;
  }>>(() => [
    { value: "volume", label: t('pricing.billingVolume'), description: t('pricing.billingVolumeDesc') },
    { value: "request", label: t('pricing.billingRequest'), description: t('pricing.billingRequestDesc') },
  ], [t]);

  const pricingQuery = useQuery({
    queryKey: ["pricing"],
    queryFn: async () => {
      const response = await apiClient.getPricing();
      return normalizePricingConfig(response.data as PricingConfig | undefined);
    },
  });

  const channelsQuery = useQuery({
    queryKey: ["channels", "pricing"],
    queryFn: async () => {
      const response = await apiClient.getChannels();
      return response.data as Channel[];
    },
  });

  const tokensQuery = useQuery({
    queryKey: ["tokens", "pricing"],
    queryFn: async () => {
      const response = await apiClient.getTokens();
      return response.data as Token[];
    },
  });

  const modelChannelMap = useMemo(() => buildModelChannelMap(channelsQuery.data || []), [channelsQuery.data]);
  const modelTokenMap = useMemo(
    () => buildModelTokenMap(tokensQuery.data || [], modelChannelMap),
    [modelChannelMap, tokensQuery.data],
  );

  const baseRows = useMemo(
    () => buildPricingRows(modelChannelMap, pricingQuery.data || {}, { sortConfiguredFirst: true }),
    [modelChannelMap, pricingQuery.data],
  );

  useEffect(() => {
    if (!pricingQuery.isFetched) return;
    const normalizedPricing = normalizePricingConfig(pricingQuery.data || {});
    const nextSignature = JSON.stringify(normalizedPricing);
    if (skipNextPricingSyncRef.current) {
      skipNextPricingSyncRef.current = false;
      lastSavedSignatureRef.current = nextSignature;
      return;
    }
    if (!hasHydratedRef.current) {
      setPricingRows(baseRows);
      setJsonValue(JSON.stringify(normalizedPricing, null, 2));
      lastSavedSignatureRef.current = nextSignature;
      hasHydratedRef.current = true;
      setSaveState("idle");
      setLastSavedAt(new Date());
      return;
    }
    // Refetches must never overwrite in-progress edits; only append new models.
    setPricingRows((current) => {
      const known = new Set(current.map((row) => row.model));
      const additions = baseRows.filter((row) => !known.has(row.model));
      return additions.length ? [...current, ...additions] : current;
    });
  }, [baseRows, pricingQuery.data, pricingQuery.isFetched]);

  const saveMutation = useMutation({
    mutationFn: async ({ config }: { config: PricingConfig; source: SaveSource; signature: string }) =>
      apiClient.savePricing(config),
    onMutate: ({ source }) => {
      if (autoSaveTimerRef.current) {
        clearTimeout(autoSaveTimerRef.current);
        autoSaveTimerRef.current = null;
      }

      if (source === "auto") {
        setSaveState("saving");
      }
    },
    onSuccess: (_response, variables) => {
      lastSavedSignatureRef.current = variables.signature;
      skipNextPricingSyncRef.current = true;
      queryClient.setQueryData(["pricing"], variables.config);
      setSaveState("saved");
      setLastSavedAt(new Date());

      if (variables.source === "manual") {
        addToast(t('pricing.savedSuccess'), "success");
      }
    },
    onError: (error: Error, variables) => {
      setSaveState("error");
      if (variables.source === "manual") {
        addToast(t('common.saveFailed', { message: error.message }), "error");
      }
    },
  });

  const channelOptions = useMemo<AutoCompleteOption[]>(() => {
    return (channelsQuery.data || [])
      .map((channel) => {
        const config = parseChannelConfig(channel);
        if (!isChannelEnabled(config)) {
          return null;
        }

        const label = config.name?.trim() || channel.key;
        return {
          value: channel.key,
          label,
          description: label === channel.key ? undefined : channel.key,
          keywords: [channel.key, label, config.type || ""].filter(Boolean),
        } satisfies AutoCompleteOption;
      })
      .filter((option) => option !== null)
      .sort((left, right) => (left.label || left.value).localeCompare(right.label || right.value, "zh-CN"));
  }, [channelsQuery.data]);

  const tokenOptions = useMemo<AutoCompleteOption[]>(() => {
    return (tokensQuery.data || [])
      .map((token) => {
        const config = parseTokenConfig(token);
        const label = config.name?.trim() || token.key;
        const channelKeys = config.channel_keys || [];

        return {
          value: token.key,
          label,
          description: label === token.key ? undefined : token.key,
          keywords: [token.key, label, ...channelKeys].filter(Boolean),
        } satisfies AutoCompleteOption;
      })
      .sort((left, right) => (left.label || left.value).localeCompare(right.label || right.value, "zh-CN"));
  }, [tokensQuery.data]);

  const billingModeOptions = useMemo<AutoCompleteOption[]>(() => {
    return BILLING_MODE_OPTIONS.map((option) => ({
      value: option.value,
      label: option.label,
      description: option.description,
      keywords: [option.value, option.label, option.description],
    }));
  }, [BILLING_MODE_OPTIONS]);

  const pricingCards = useMemo(() => {
    return pricingRows.map((row) => {
      const channels = modelChannelMap.get(row.model) || [];
      const tokens = modelTokenMap.get(row.model) || [];
      const searchTarget = [
        row.model,
        row.billingMode,
        BILLING_MODE_OPTIONS.find((option) => option.value === row.billingMode)?.label || "",
        ...channels.flatMap((channel) => channel.keywords),
        ...tokens.flatMap((token) => token.keywords),
      ]
        .join(" ")
        .toLowerCase();

      return {
        ...row,
        channels,
        tokens,
        isCustomized: isCustomPricingRow(row),
        searchTarget,
      };
    });
  }, [modelChannelMap, modelTokenMap, pricingRows, BILLING_MODE_OPTIONS]);

  useEffect(() => {
    setSelectedChannels((current) =>
      current.filter((value) => channelOptions.some((option) => option.value === value)),
    );
  }, [channelOptions]);

  useEffect(() => {
    setSelectedTokens((current) => current.filter((value) => tokenOptions.some((option) => option.value === value)));
  }, [tokenOptions]);

  useEffect(() => {
    setSelectedBillingModes((current) =>
      current.filter((value) => billingModeOptions.some((option) => option.value === value)),
    );
  }, [billingModeOptions]);

  const filteredCards = useMemo(() => {
    const normalizedSearchQuery = deferredSearchQuery.trim().toLowerCase();

    return pricingCards.filter((card) => {
      if (selectedChannels.length > 0 && !card.channels.some((channel) => selectedChannels.includes(channel.key))) {
        return false;
      }

      if (selectedTokens.length > 0 && !card.tokens.some((token) => selectedTokens.includes(token.key))) {
        return false;
      }

      if (selectedBillingModes.length > 0 && !selectedBillingModes.includes(card.billingMode)) {
        return false;
      }

      if (normalizedSearchQuery && !card.searchTarget.includes(normalizedSearchQuery)) {
        return false;
      }

      return true;
    });
  }, [deferredSearchQuery, pricingCards, selectedBillingModes, selectedChannels, selectedTokens]);

  const handleRefresh = () => {
    hasHydratedRef.current = false;
    pricingQuery.refetch();
    channelsQuery.refetch();
    tokensQuery.refetch();
  };

  const buildConfigFromRows = (rows: PricingRow[]): PricingConfig => {
    return Object.fromEntries(
      rows
        .map((row) => {
          const normalizedModel = row.model.trim();
          if (!normalizedModel) {
            return null;
          }

          const sanitized = sanitizePricingEntry(row);
          if (!sanitized) {
            return null;
          }

          return [normalizedModel, sanitized] as const;
        })
        .filter((entry): entry is readonly [string, Partial<PricingModel>] => entry !== null),
    );
  };

  const normalizedJsonConfig = useMemo(() => {
    if (editMode !== "json") {
      return null;
    }

    try {
      return normalizePricingConfig(JSON.parse(jsonValue) as PricingConfig);
    } catch {
      return null;
    }
  }, [editMode, jsonValue]);

  const currentPricingConfig = useMemo(() => {
    return editMode === "cards" ? buildConfigFromRows(pricingRows) : normalizedJsonConfig;
  }, [editMode, normalizedJsonConfig, pricingRows]);

  const currentPricingSignature = useMemo(() => {
    return currentPricingConfig ? JSON.stringify(currentPricingConfig) : null;
  }, [currentPricingConfig]);

  useEffect(() => {
    if (!hasHydratedRef.current) {
      return;
    }

    if (editMode === "json" && normalizedJsonConfig === null) {
      setSaveState("invalid");
      return;
    }

    if (!currentPricingSignature) {
      return;
    }

    if (saveMutation.isPending) {
      return;
    }

    if (currentPricingSignature === lastSavedSignatureRef.current) {
      if (saveState === "saving") {
        setSaveState("saved");
      }
      return;
    }

    autoSaveTimerRef.current = setTimeout(() => {
      saveMutation.mutate({
        config: currentPricingConfig!,
        source: "auto",
        signature: currentPricingSignature,
      });
    }, AUTO_SAVE_DELAY_MS);

    return () => {
      if (autoSaveTimerRef.current) {
        clearTimeout(autoSaveTimerRef.current);
        autoSaveTimerRef.current = null;
      }
    };
  }, [currentPricingConfig, currentPricingSignature, editMode, normalizedJsonConfig, saveMutation, saveState]);

  const handleSave = () => {
    if (autoSaveTimerRef.current) {
      clearTimeout(autoSaveTimerRef.current);
      autoSaveTimerRef.current = null;
    }

    if (editMode === "cards") {
      const config = buildConfigFromRows(pricingRows);
      saveMutation.mutate({
        config,
        source: "manual",
        signature: JSON.stringify(config),
      });
      return;
    }

    try {
      const parsed = JSON.parse(jsonValue) as PricingConfig;
      const config = normalizePricingConfig(parsed);
      saveMutation.mutate({
        config,
        source: "manual",
        signature: JSON.stringify(config),
      });
    } catch {
      setSaveState("invalid");
      addToast(t('common.jsonFormatError'), "error");
    }
  };

  const toggleEditMode = () => {
    if (editMode === "cards") {
      setJsonValue(JSON.stringify(buildConfigFromRows(pricingRows), null, 2));
      setEditMode("json");
      return;
    }

    try {
      const parsed = normalizePricingConfig(JSON.parse(jsonValue));
      setPricingRows(buildPricingRows(modelChannelMap, parsed, { sortConfiguredFirst: true }));
      setEditMode("cards");
    } catch {
      addToast(t('common.jsonFormatError'), "error");
    }
  };

  const updateRow = (model: string, field: PricingField, nextValue: string) => {
    const normalizedValue = normalizePricingNumber(nextValue, 0);

    setPricingRows((current) =>
      current.map((row) =>
        row.model === model
          ? {
              ...row,
              [field]: normalizedValue,
              legacyRequest: 0,
            }
          : row,
      ),
    );
  };

  const updateBillingMode = (model: string, nextMode: PricingBillingMode) => {
    setPricingRows((current) =>
      current.map((row) =>
        row.model === model
          ? {
              ...row,
              billingMode: nextMode,
              legacyRequest: row.billingMode === nextMode ? row.legacyRequest : 0,
            }
          : row,
      ),
    );
  };

  const isFetching = pricingQuery.isFetching || channelsQuery.isFetching || tokensQuery.isFetching;
  const saveHint = (() => {
    switch (saveState) {
      case "saving":
        return t('common.autoSaving');
      case "error":
        return t('common.autoSaveFailed');
      case "invalid":
        return t('common.jsonCannotAutoSave');
      default:
        return t('common.savedAt', { time: formatSaveTime(lastSavedAt) });
    }
  })();

  return (
    <PageContainer
      title={t('pricing.title')}
      description={t('pricing.description')}
      actions={
        <div className="flex items-center gap-2">
          <span className="hidden text-xs text-muted-foreground md:inline">{saveHint}</span>
          <Button variant="outline" size="sm" onClick={handleRefresh} disabled={isFetching}>
            <RefreshCw className={cn("h-4 w-4", isFetching && "animate-spin")} />
          </Button>
          <Button variant="outline" size="sm" onClick={toggleEditMode}>
            {editMode === "cards" ? <FileJson className="h-4 w-4" /> : <FileText className="h-4 w-4" />}
            <span className="hidden sm:inline ml-1">{editMode === "cards" ? t('common.json') : t('pricing.cards')}</span>
          </Button>
          <Button variant="outline" size="sm" onClick={runSyncPreview} disabled={syncBusy}>
            <RefreshCw className={cn("h-4 w-4 mr-1", syncBusy && "animate-spin")} /> Sync prices
          </Button>
          <Button size="sm" onClick={handleSave} disabled={saveMutation.isPending}>
            <Check className="h-4 w-4 mr-1" />
            {t('common.save')}
          </Button>
        </div>
      }
    >
      <div className="space-y-6">
        <Card className="border-0 p-6">
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
            <MultiSelectAutocompleteField
              label={t('pricing.channelFilter')}
              placeholder={t('pricing.channelFilterPlaceholder')}
              selectedValues={selectedChannels}
              onChange={setSelectedChannels}
              options={channelOptions}
              emptyText={t('pricing.noMatchingChannels')}
            />

            <MultiSelectAutocompleteField
              label={t('pricing.billingTypeFilter')}
              placeholder={t('pricing.billingTypePlaceholder')}
              selectedValues={selectedBillingModes}
              onChange={setSelectedBillingModes}
              options={billingModeOptions}
              emptyText={t('pricing.noMatchingBillingType')}
            />

            <MultiSelectAutocompleteField
              label={t('pricing.tokenFilter')}
              placeholder={t('pricing.tokenFilterPlaceholder')}
              selectedValues={selectedTokens}
              onChange={setSelectedTokens}
              options={tokenOptions}
              emptyText={t('pricing.noMatchingTokens')}
            />

            <div className="space-y-2">
              <Label className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{t('common.search')}</Label>
              <div className="relative">
                <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  value={searchQuery}
                  onChange={(event) => setSearchQuery(event.target.value)}
                  placeholder={t('pricing.searchPlaceholder')}
                  className="h-10 pl-9"
                />
              </div>
            </div>
          </div>
        </Card>

        <Card className="p-5">
          <h3 className="text-base font-semibold">Cost calculator</h3>
          <p className="mb-4 text-sm text-muted-foreground">Live estimate from the rates below (USD per 1M tokens). Empty rate = unpriced, not zero-cost by design.</p>
          {(() => { const row = pricingRows.find((r) => r.model === calc.model) || pricingRows[0]; if (!row) return <p className="text-sm text-muted-foreground">No models yet.</p>;
            const parts = [["Input", calc.input, row.input], ["Cached input", calc.cached, row.cache], ["Output", calc.output, row.output]] as const;
            const total = parts.reduce((sum, [, n, rate]) => sum + (n / 1_000_000) * (rate || 0), 0);
            return (<div className="grid gap-4 md:grid-cols-[1fr_repeat(3,120px)_1fr] md:items-end">
              <label className="space-y-1.5"><span className="text-sm font-medium">Model</span>
                <select aria-label="Calculator model" className="h-10 w-full rounded-lg border border-border-strong bg-card px-3 font-mono text-sm" value={row.model} onChange={(e) => setCalc({ ...calc, model: e.target.value })}>
                  {pricingRows.map((r) => <option key={r.model} value={r.model}>{r.model}</option>)}
                </select></label>
              {(["input", "cached", "output"] as const).map((k) => (
                <label key={k} className="space-y-1.5"><span className="text-sm font-medium capitalize">{k} tokens</span>
                  <Input type="number" min="0" className="text-right tabular" value={calc[k]} onChange={(e) => setCalc({ ...calc, [k]: Math.max(0, Number(e.target.value) || 0) })} /></label>
              ))}
              <div className="text-sm"><div className="tabular text-[22px] font-semibold leading-8">${total.toFixed(6)}</div>
                <div className="text-xs text-muted-foreground">{parts.map(([label, n, rate]) => `${label} ${n.toLocaleString()} × $${rate || 0}/1M`).join(" · ")}</div></div>
            </div>); })()}
        </Card>
        {syncDiff && (
          <Card className="p-4 text-sm space-y-2">
            <div className="font-medium">Auto-sync preview (LiteLLM price list, manual prices always win)</div>
            {syncDiff.length === 0 && <p className="text-muted-foreground">No models to sync.</p>}
            {syncDiff.map((d) => (
              <div key={d.model} className="flex flex-wrap gap-x-3 font-mono text-xs">
                <span>{d.model}</span><span className="text-muted-foreground">{d.action}</span>
                {d.proposed && <span>in ${d.proposed.input ?? "-"} / out ${d.proposed.output ?? "-"} / cache ${d.proposed.cache ?? "-"} / write ${d.proposed.cacheCreation ?? "-"} per 1M</span>}
              </div>
            ))}
            <div className="flex gap-2 pt-1">
              <Button size="sm" onClick={applySync} disabled={syncBusy}>Apply auto prices (manual kept)</Button>
              <Button size="sm" variant="outline" onClick={() => setSyncDiff(null)}>Cancel</Button>
            </div>
          </Card>
        )}
        {(() => { const unpriced = pricingRows.filter((r) => !(r.input > 0 || r.output > 0 || r.cache > 0 || r.cacheCreation > 0 || r.legacyRequest > 0)); return unpriced.length > 0 ? (
          <Card className="border-warning/40 bg-warning-tint p-4 text-sm">
            <span className="font-medium text-warning">Unpriced models ({unpriced.length}):</span>{" "}
            <span className="inline-flex flex-wrap gap-1">{unpriced.map((r) => <button key={r.model} type="button" onClick={() => setSearchQuery(r.model)} className="rounded-full bg-warning-tint px-2 py-0.5 font-mono text-xs text-warning underline-offset-2 hover:underline">{r.model}</button>)}</span>
            <span className="text-muted-foreground"> — requests to these models cost $0 until you enter rates. Volume prices are USD per 1M tokens; request mode is USD per request. Example shown per row: 1k input + 500 cached + 500 output.</span>
          </Card>) : null; })()}
        {editMode === "cards" ? (
          pricingQuery.isLoading || channelsQuery.isLoading || tokensQuery.isLoading ? (
            <Card><div className="divide-y" aria-label={t('pricing.loadingModels')}>
              {Array.from({ length: 4 }, (_, i) => (
                <div key={i} className="flex items-center gap-4 p-4">
                  <div className="flex-1 space-y-2"><Skeleton className="h-4 w-48" /><Skeleton className="h-3 w-72 max-w-full" /></div>
                  <Skeleton className="h-9 w-28" />
                </div>
              ))}
            </div></Card>
          ) : pricingCards.length === 0 ? (
            <Card className="border-0 py-16 text-center">
              <CardContent>
                <div className="text-lg font-semibold">{t('pricing.noModels')}</div>
                <p className="mt-2 text-sm text-muted-foreground">
                  {t('pricing.noModelsHint')}
                </p>
              </CardContent>
            </Card>
          ) : (
            <Card>
              <div className="divide-y">
                {filteredCards.map((card) => (
                  <div key={card.model} className="p-4 hover:bg-muted/30 transition-colors">
                    {/* Mobile Layout */}
                    <div className="md:hidden space-y-3">
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="font-medium font-mono truncate" title={card.model}>{card.model}</span><span className={cn("rounded-full px-2 py-0.5 text-[11px] font-medium", card.isCustomized ? "bg-primary-tint text-primary-hover dark:text-primary" : "bg-surface-2 text-muted-foreground")}>{card.isCustomized ? "Manual" : "Unpriced"}</span>
                            <span
                              className={cn(
                                "w-2 h-2 rounded-full flex-shrink-0",
                                card.isCustomized ? "bg-success" : "bg-muted",
                              )}
                            />
                          </div>
                          {card.isCustomized ? (
                            <p className="text-xs text-muted-foreground/60 mt-0.5">{formatEstimatedPricingCost(card)}</p>
                          ) : (
                            <p className="text-xs text-muted-foreground/60 mt-0.5">{t('common.free')}</p>
                          )}
                        </div>
                        <div className="flex flex-shrink-0">
                          {BILLING_MODE_OPTIONS.map((option) => (
                            <Button
                              key={option.value}
                              type="button"
                              size="sm"
                              className={cn(
                                "h-6 px-2 text-xs shadow-none! bg-transparent! text-muted-foreground",
                                card.billingMode === option.value && "bg-success/5! text-success",
                              )}
                              onClick={() => updateBillingMode(card.model, option.value)}
                            >
                              {option.label}
                            </Button>
                          ))}
                        </div>
                      </div>

                      <div className="grid grid-cols-3 gap-2 rounded-lg bg-background/60 px-3 py-2">
                        {FIELD_META.map((field) => (
                          <label key={field.key} className="flex flex-col gap-0.5 min-w-0">
                            <span className="text-xs font-medium text-muted-foreground">{field.label}</span>
                            <PricingNumberInput value={card[field.key]} onCommit={(v) => updateRow(card.model, field.key, v)} placeholder={field.placeholder} className="h-7 border-0 bg-transparent px-2 font-mono text-sm" />
                          </label>
                        ))}
                      </div>

                      {card.legacyRequest > 0 && (
                        <p className="text-[11px] leading-5 text-muted-foreground">
                          {t('pricing.legacyRequestNote', { price: card.legacyRequest.toFixed(PRICING_DECIMALS) })}
                        </p>
                      )}

                      <ChannelBadges channels={card.channels} emptyText={t('pricing.noChannelsForModel')} />
                    </div>

                    {/* Desktop Layout */}
                    <div className="hidden md:flex md:items-center md:gap-4">
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="font-medium font-mono truncate" title={card.model}>{card.model}</span><span className={cn("rounded-full px-2 py-0.5 text-[11px] font-medium", card.isCustomized ? "bg-primary-tint text-primary-hover dark:text-primary" : "bg-surface-2 text-muted-foreground")}>{card.isCustomized ? "Manual" : "Unpriced"}</span>
                          <span
                            className={cn(
                              "w-2 h-2 rounded-full flex-shrink-0",
                              card.isCustomized ? "bg-success" : "bg-muted",
                            )}
                          />
                        </div>
                      </div>

                      <div className="w-36 flex-shrink-0 text-center">
                        {card.isCustomized ? (
                          <span className="block text-xs text-muted-foreground/60 truncate">
                            {formatEstimatedPricingCost(card)}
                          </span>
                        ) : (
                          <span className="text-xs text-muted-foreground/60">{t('common.free')}</span>
                        )}
                      </div>

                      <div className="flex flex-shrink-0">
                        {BILLING_MODE_OPTIONS.map((option) => (
                          <Button
                            key={option.value}
                            type="button"
                            size="sm"
                            className={cn(
                              "h-6 px-2 text-xs shadow-none! bg-transparent! text-muted-foreground",
                              card.billingMode === option.value && "bg-success/5! text-success",
                            )}
                            onClick={() => updateBillingMode(card.model, option.value)}
                          >
                            {option.label}
                          </Button>
                        ))}
                      </div>

                      {FIELD_META.map((field) => (
                        <label key={field.key} className="flex items-center gap-1 w-32 flex-shrink-0">
                          <span className="flex-shrink-0 text-xs font-medium text-muted-foreground">{field.label}</span>
                          <PricingNumberInput value={card[field.key]} onCommit={(v) => updateRow(card.model, field.key, v)} placeholder={field.placeholder} className="h-7 border-0 bg-background/60 px-2 font-mono text-sm" />
                        </label>
                      ))}

                    </div>

                    <div className="hidden md:block">
                      <ChannelBadges channels={card.channels} emptyText={t('pricing.noChannelsForModel')} />
                    </div>
                  </div>
                ))}
                {filteredCards.length === 0 && (
                  <div className="p-8 text-center">
                    <div className="text-lg font-semibold">{t('pricing.noMatchingCards')}</div>
                    <p className="mt-2 text-sm text-muted-foreground">
                      {t('pricing.noMatchingCardsHint')}
                    </p>
                  </div>
                )}
              </div>
            </Card>
          )
        ) : (
          <Card className="border-0">
            <CardHeader>
              <CardTitle className="text-lg">{t('pricing.jsonConfigTitle')}</CardTitle>
              <CardDescription>
                {t('pricing.jsonConfigDesc')}
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-2">
              <Textarea
                value={jsonValue}
                onChange={(event) => setJsonValue(event.target.value)}
                rows={24}
                className="font-mono text-sm"
                placeholder='{"gpt-4.1": {"billingMode": "volume", "input": 0.8, "output": 3.2}}'
              />
              <p className="text-xs text-muted-foreground">
                {t('pricing.jsonFormatHint')}
              </p>
            </CardContent>
          </Card>
        )}
      </div>
    </PageContainer>
  );
}
