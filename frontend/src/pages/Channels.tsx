import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useParams } from "react-router-dom";
import { apiClient } from "@/api/client";
import { Channel, ChannelConfig, ChannelEndpoint, ChannelModelMapping, EndpointHealth } from "@/types";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { ButtonGroup } from "@/components/ui/button-group";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Switch } from "@/components/ui/switch";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { useToast } from "@/components/ui/use-toast";
import { cn } from "@/lib/utils";
import {
  Plus,
  RefreshCw,
  Pencil,
  Trash2,
  FileJson,
  FileText,
  Link as LinkIcon,
  ArrowLeft,
  Check,
  MoreHorizontal,
  Search,
  Globe,
  Cpu,
  SlidersHorizontal,
  Activity,
  Copy,
  Eye,
  EyeOff,
  ChevronUp,
  ChevronDown,
  RotateCcw,
} from "lucide-react";
import { PageContainer } from "@/components/ui/page-container";
import { Skeleton } from "@/components/ui/skeleton";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { useTranslation } from "react-i18next";
import { providerLabel } from "@/lib/provider-labels";
import { StickySaveBar } from "@/components/ui/action-bar";
import i18n from "@/i18n";

type EditMode = "form" | "json";
type ModelEditorMode = "visual" | "json";
type ChannelStatusFilter = "all" | "enabled" | "disabled";
type JsonObject = Record<string, unknown>;
type ModelRow = { id: string; name: string; enabled: boolean; default_params?: JsonObject };
type FetchedModelCandidate = { id: string; label: string };
// One editable failover entry: a base URL paired with its own key. Rows are
// local form state (never refetch-overwritten) so deleting text sticks.
type EndpointRow = { id: string; label: string; endpoint: string; api_key: string; enabled: boolean };

let endpointIdCounter = 0;
const createEndpointId = (): string => {
  endpointIdCounter += 1;
  const random = typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID().slice(0, 8)
    : Math.random().toString(36).slice(2, 10);
  return `ep-${random}-${endpointIdCounter}`;
};

const createEmptyEndpointRow = (endpoint = "", id = createEndpointId()): EndpointRow => ({
  id,
  label: "",
  endpoint,
  api_key: "",
  enabled: true,
});

const isEmptyEndpointRow = (row: EndpointRow): boolean =>
  !row.label.trim() && !row.endpoint.trim() && !row.api_key.trim();

const isCompleteEndpointRow = (row: EndpointRow): boolean =>
  Boolean(row.endpoint.trim() && row.api_key.trim());

// Rows -> config entries: blank rows drop out, fields trim, label omits when empty.
const endpointRowsToEntries = (rows: EndpointRow[]): ChannelEndpoint[] =>
  rows
    .filter((row) => !isEmptyEndpointRow(row))
    .map((row) => {
      const entry: ChannelEndpoint = {
        id: row.id,
        endpoint: row.endpoint.trim(),
        api_key: row.api_key.trim(),
        enabled: row.enabled !== false,
      };
      if (row.label.trim()) entry.label = row.label.trim();
      return entry;
    });

// Legacy mirror for backward compat: first enabled (complete) URL + enabled keys.
const legacyEndpointMirror = (entries: ChannelEndpoint[]): { endpoint: string; api_keys: string[] } => {
  const enabledComplete = entries.filter((e) => e.enabled !== false && e.endpoint && e.api_key);
  const keys = enabledComplete.length > 0
    ? enabledComplete.map((e) => e.api_key)
    : entries.filter((e) => e.enabled !== false && e.api_key).map((e) => e.api_key);
  return {
    endpoint: enabledComplete[0]?.endpoint || entries[0]?.endpoint || "",
    api_keys: [...new Set(keys)],
  };
};

// Normalize stored endpoints, or synthesize one row per legacy key on the
// legacy URL (ids ep-1, ep-2, ... matching the backend's migration).
// Partial entries (URL or key missing) are kept so the form can fix them.
const normalizeEndpointEntries = (config: ChannelConfig, mergedKeys: string[]): ChannelEndpoint[] => {
  const seenIds = new Set<string>();
  const dedupeId = (rawId: unknown, index: number): string => {
    let id = typeof rawId === "string" && rawId.trim() ? rawId.trim() : `ep-${index + 1}`;
    while (seenIds.has(id)) id = `${id}-${index + 1}`;
    seenIds.add(id);
    return id;
  };
  if (Array.isArray(config.endpoints) && config.endpoints.length > 0) {
    const entries: ChannelEndpoint[] = [];
    config.endpoints.forEach((raw, index) => {
      if (!raw || typeof raw !== "object") return;
      const endpoint = typeof raw.endpoint === "string" ? raw.endpoint.trim() : "";
      const apiKey = typeof raw.api_key === "string" ? raw.api_key.trim() : "";
      const label = typeof raw.label === "string" ? raw.label.trim() : "";
      if (!endpoint && !apiKey && !label) return;
      const entry: ChannelEndpoint = {
        id: dedupeId(raw.id, index),
        endpoint,
        api_key: apiKey,
        enabled: raw.enabled !== false,
      };
      if (label) entry.label = label;
      entries.push(entry);
    });
    if (entries.length > 0) return entries;
  }
  const legacyEndpoint = typeof config.endpoint === "string" ? config.endpoint.trim() : "";
  return mergedKeys.map((key, index) => ({
    id: dedupeId(undefined, index),
    endpoint: legacyEndpoint,
    api_key: key,
    enabled: true,
  }));
};

const buildEndpointRows = (config: ChannelConfig): EndpointRow[] => {
  const entries = config.endpoints || [];
  if (entries.length === 0) return [createEmptyEndpointRow(config.endpoint || "", "ep-1")];
  return entries.map((entry) => ({
    id: entry.id,
    label: entry.label || "",
    endpoint: entry.endpoint || "",
    api_key: entry.api_key || "",
    enabled: entry.enabled !== false,
  }));
};

// Returns a validation message, or null when the rows can be saved.
const validateEndpointRows = (rows: EndpointRow[]): string | null => {
  const partialIndex = rows.findIndex(
    (row) => !isEmptyEndpointRow(row) && !isCompleteEndpointRow(row),
  );
  if (partialIndex >= 0) {
    return `Endpoint ${partialIndex + 1} needs both a URL and an API key — complete it or remove it.`;
  }
  if (!rows.some((row) => row.enabled !== false && isCompleteEndpointRow(row))) {
    return "At least one enabled endpoint with a URL and API key is required.";
  }
  return null;
};

const channelTypes = [
  "openai", "openai-responses", "claude", "claude-to-openai", "gemini",
  "openai-audio", "azure-openai", "azure-openai-audio", "azure-openai-responses",
].map((value) => ({ value, label: providerLabel(value) }));

type ProviderPreset = {
  id: string; label: string; host: string; type: ChannelConfig["type"];
  endpoint: string; name: string; key: string;
};
const providerPresets: ProviderPreset[] = [
  { id: "openai", label: "OpenAI Compatible", host: "api.openai.com", type: "openai", endpoint: "https://api.openai.com/v1/", name: "OpenAI", key: "openai" },
  { id: "responses", label: "Responses API", host: "api.openai.com", type: "openai-responses", endpoint: "https://api.openai.com/v1/", name: "Responses", key: "responses" },
  { id: "anthropic", label: "Anthropic", host: "api.anthropic.com", type: "claude", endpoint: "https://api.anthropic.com/v1/", name: "Anthropic", key: "anthropic" },
  { id: "gemini", label: "Gemini", host: "generativelanguage.googleapis.com", type: "gemini", endpoint: "https://generativelanguage.googleapis.com/v1beta/openai/", name: "Gemini", key: "gemini" },
  { id: "azure", label: "Azure OpenAI", host: "your-resource.openai.azure.com", type: "azure-openai", endpoint: "https://your-resource.openai.azure.com/", name: "Azure OpenAI", key: "azure" },
  { id: "custom", label: "Custom endpoint", host: "your gateway host", type: "openai", endpoint: "", name: "", key: "" },
];

const providerGroupOf = (config: ChannelConfig): string => {
  const type = config.type || "openai";
  if (type.startsWith("azure")) return "Azure OpenAI";
  if (type.startsWith("claude")) return "Anthropic";
  if (type === "gemini") return "Google Gemini";
  if ((config.endpoint || "").includes("api.openai.com")) return "OpenAI";
  return "OpenAI-compatible";
};

const channelWeightOptions = Array.from({ length: 6 }, (_, weight) => ({
  value: weight,
  label: String(weight),
}));

const createEmptyModelRow = (): ModelRow => ({
  id: "",
  name: "",
  enabled: true,
});

const createDefaultChannelFormData = (): ChannelConfig => ({
  name: "",
  type: "openai",
  endpoint: "",
  endpoints: [],
  enabled: true,
  weight: 0,
  api_keys: [],
  auto_retry: true,
  auto_rotate: true,
  models: [],
});

const normalizeChannelWeight = (weight: number | undefined): number => {
  if (typeof weight !== "number" || !Number.isFinite(weight)) {
    return 0;
  }

  return Math.min(5, Math.max(0, Math.trunc(weight)));
};

const parseApiKeys = (value: string): string[] => {
  const seen = new Set<string>();

  return value
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .filter((line) => {
      if (seen.has(line)) {
        return false;
      }
      seen.add(line);
      return true;
    });
};

const normalizeDefaultParams = (defaultParams: unknown): JsonObject | undefined => {
  if (!defaultParams || typeof defaultParams !== "object" || Array.isArray(defaultParams)) {
    return undefined;
  }

  if (Object.keys(defaultParams).length === 0) {
    return undefined;
  }

  return defaultParams as JsonObject;
};

const normalizeModels = (models?: ChannelModelMapping[]): ChannelModelMapping[] => {
  if (!Array.isArray(models)) {
    return [];
  }

  return models
    .map((model) => {
      const normalizedModel: ChannelModelMapping = {
        id: typeof model?.id === "string" ? model.id.trim() : "",
        name: typeof model?.name === "string" ? model.name.trim() : "",
        enabled: model?.enabled !== false,
      };
      const defaultParams = normalizeDefaultParams(model?.default_params);
      if (defaultParams) {
        normalizedModel.default_params = defaultParams;
      }
      return normalizedModel;
    })
    .filter((model) => model.id.length > 0)
    .map((model) => {
      const normalizedModel: ChannelModelMapping = {
        id: model.id,
        name: model.name || model.id,
        enabled: model.enabled,
      };
      const defaultParams = normalizeDefaultParams(model.default_params);
      if (defaultParams) {
        normalizedModel.default_params = defaultParams;
      }
      return normalizedModel;
    });
};

const getChannelModels = (config: ChannelConfig): ChannelModelMapping[] => {
  const normalizedModels = normalizeModels(config.models);
  if (normalizedModels.length > 0) {
    return normalizedModels;
  }

  const deploymentMapper = config.deployment_mapper || {};
  const supportedModels = Array.isArray(config.supported_models) ? config.supported_models : [];
  const legacyModels: ChannelModelMapping[] = [];
  const seenNames = new Set<string>();

  const pushModel = (id: string, name?: string, enabled = true) => {
    const normalizedId = id.trim();
    const normalizedName = (name || id).trim();

    if (!normalizedId || !normalizedName || seenNames.has(normalizedName)) {
      return;
    }

    seenNames.add(normalizedName);
    legacyModels.push({
      id: normalizedId,
      name: normalizedName,
      enabled,
    });
  };

  supportedModels.forEach((modelName) => {
    const normalizedName = typeof modelName === "string" ? modelName.trim() : "";
    if (!normalizedName) {
      return;
    }
    pushModel(deploymentMapper[normalizedName] || normalizedName, normalizedName);
  });

  Object.entries(deploymentMapper).forEach(([modelName, modelId]) => {
    if (typeof modelId !== "string") {
      return;
    }
    pushModel(modelId, modelName);
  });

  return legacyModels;
};

const normalizeChannelFormConfig = (config: ChannelConfig): ChannelConfig => {
  const legacyApiKey = typeof config.api_key === "string" ? config.api_key.trim() : "";
  const rawApiKeys = Array.isArray(config.api_keys) ? config.api_keys : [];
  const mergedKeys = parseApiKeys([legacyApiKey, ...rawApiKeys].join("\n"));
  const models = getChannelModels(config);
  const endpoints = normalizeEndpointEntries(config, mergedKeys);
  const mirror = legacyEndpointMirror(endpoints);

  return {
    ...config,
    api_key: undefined,
    enabled: config.enabled ?? true,
    weight: normalizeChannelWeight(config.weight),
    endpoint: mirror.endpoint || (typeof config.endpoint === "string" ? config.endpoint : ""),
    endpoints,
    api_keys: mirror.api_keys,
    auto_retry: config.auto_retry ?? true,
    auto_rotate: config.auto_rotate ?? true,
    models,
    supported_models: undefined,
    deployment_mapper: undefined,
  };
};

const parseChannelValue = (channel: Channel): ChannelConfig => {
  if (typeof channel.value !== "string") {
    return channel.value;
  }

  try {
    return JSON.parse(channel.value) as ChannelConfig;
  } catch {
    return createDefaultChannelFormData();
  }
};

const buildChannelValue = (source: Channel["value"], config: ChannelConfig): Channel["value"] => {
  return typeof source === "string" ? JSON.stringify(config) : config;
};

const isEmptyModelRow = (row: ModelRow): boolean => {
  return !row.id.trim() && !row.name.trim();
};

const ensureTrailingEmptyModelRow = (rows: ModelRow[]): ModelRow[] => {
  const meaningfulRows = rows.filter((row) => !isEmptyModelRow(row));
  return [...meaningfulRows, createEmptyModelRow()];
};

const buildRowsFromModels = (models: ChannelModelMapping[]): ModelRow[] => {
  return ensureTrailingEmptyModelRow(
    models.map((model) => ({
      id: model.id,
      name: model.name,
      enabled: model.enabled !== false,
      default_params: normalizeDefaultParams(model.default_params),
    })),
  );
};

const serializeModels = (models: ChannelModelMapping[]): string => {
  return JSON.stringify(models, null, 2);
};

const formatDefaultParams = (defaultParams?: JsonObject): string => {
  return defaultParams ? JSON.stringify(defaultParams, null, 2) : "";
};

const validateDefaultParamsValue = (value: unknown): { defaultParams?: JsonObject; error?: string } => {
  if (value == null || typeof value !== "object" || Array.isArray(value)) {
    return { error: i18n.t("channels.validation.defaultParamsJsonMustBeObject") };
  }

  return { defaultParams: normalizeDefaultParams(value) };
};

const parseDefaultParamsJson = (value: string): { defaultParams?: JsonObject; error?: string } => {
  const trimmedValue = value.trim();
  if (!trimmedValue) {
    return {};
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmedValue);
  } catch {
    return { error: i18n.t("channels.validation.defaultParamsJsonInvalid") };
  }

  return validateDefaultParamsValue(parsed);
};

const getDefaultParamsCount = (defaultParams?: JsonObject): number => {
  return defaultParams ? Object.keys(defaultParams).length : 0;
};

const validateModels = (models: ChannelModelMapping[]): string | null => {
  if (models.length === 0) {
    return i18n.t("channels.validation.atLeastOneModel");
  }

  const names = new Set<string>();
  for (const model of models) {
    if (names.has(model.name)) {
      return i18n.t("channels.validation.duplicateModelName", { name: model.name });
    }
    names.add(model.name);
  }

  return null;
};

const parseModelsFromRows = (rows: ModelRow[]): { models: ChannelModelMapping[]; error?: string } => {
  const activeRows = rows.filter((row) => !isEmptyModelRow(row));

  for (const row of activeRows) {
    if (!row.id.trim()) {
      return { models: [], error: i18n.t("channels.validation.modelIdEmpty") };
    }
  }

  const models = activeRows.map((row) => {
    const id = row.id.trim();
    const name = row.name.trim() || id;
    const model: ChannelModelMapping = { id, name, enabled: row.enabled !== false };
    const defaultParams = normalizeDefaultParams(row.default_params);
    if (defaultParams) {
      model.default_params = defaultParams;
    }
    return model;
  });

  const validationError = validateModels(models);
  if (validationError) {
    return { models: [], error: validationError };
  }

  return { models };
};

const parseModelsFromJson = (value: string): { models: ChannelModelMapping[]; error?: string } => {
  let parsed: unknown;

  try {
    parsed = JSON.parse(value);
  } catch {
    return { models: [], error: i18n.t("channels.validation.modelJsonInvalid") };
  }

  if (!Array.isArray(parsed)) {
    return { models: [], error: i18n.t("channels.validation.modelJsonMustBeArray") };
  }

  const models: ChannelModelMapping[] = [];

  for (const item of parsed) {
    if (!item || typeof item !== "object") {
      return { models: [], error: i18n.t("channels.validation.modelJsonItemMustBeObject") };
    }

    const id = typeof (item as ChannelModelMapping).id === "string" ? (item as ChannelModelMapping).id.trim() : "";
    const rawName =
      typeof (item as ChannelModelMapping).name === "string" ? (item as ChannelModelMapping).name.trim() : "";
    const rawDefaultParams = (item as ChannelModelMapping).default_params;

    if (!id) {
      return { models: [], error: i18n.t("channels.validation.modelJsonIdEmpty") };
    }

    const defaultParamsResult = rawDefaultParams == null ? {} : validateDefaultParamsValue(rawDefaultParams);
    if (defaultParamsResult.error) {
      return { models: [], error: defaultParamsResult.error };
    }

    const model: ChannelModelMapping = {
      id,
      name: rawName || id,
      enabled: (item as ChannelModelMapping).enabled !== false,
    };
    if (defaultParamsResult.defaultParams) {
      model.default_params = defaultParamsResult.defaultParams;
    }
    models.push(model);
  }

  const validationError = validateModels(models);
  if (validationError) {
    return { models: [], error: validationError };
  }

  return { models };
};

const normalizeFetchedModelCandidates = (models: ChannelModelMapping[]): FetchedModelCandidate[] => {
  const candidates: FetchedModelCandidate[] = [];
  const seenIds = new Set<string>();

  models.forEach((model) => {
    const id = typeof model.id === "string" ? model.id.trim() : "";
    const label = typeof model.name === "string" ? model.name.trim() : "";

    if (!id || seenIds.has(id)) {
      return;
    }

    seenIds.add(id);
    candidates.push({
      id,
      label: label || id,
    });
  });

  return candidates;
};

const buildInitialFetchedModelSelection = (
  candidates: FetchedModelCandidate[],
  currentModels: ChannelModelMapping[],
): string[] => {
  if (currentModels.length === 0) {
    return candidates.map((candidate) => candidate.id);
  }

  const currentModelIds = new Set(currentModels.map((model) => model.id));
  return candidates.filter((candidate) => currentModelIds.has(candidate.id)).map((candidate) => candidate.id);
};

const trimSlashes = (value: string): string => value.replace(/^\/+|\/+$/g, "");

const joinPath = (...segments: string[]): string => {
  const cleanedSegments = segments.map((segment) => trimSlashes(segment)).filter((segment) => segment.length > 0);

  return `/${cleanedSegments.join("/")}`;
};

const getChannelRequestPreviewPath = (type: string | undefined): string => {
  switch (type) {
    case "claude":
      return "/v1/messages";
    case "openai-audio":
    case "azure-openai-audio":
      return "/v1/audio/speech";
    case "openai-responses":
    case "azure-openai-responses":
      return "/v1/responses";
    case "openai":
    case "azure-openai":
    case "claude-to-openai":
    default:
      return "/v1/chat/completions";
  }
};

const isGeminiChannelType = (type: string | undefined): boolean => {
  return type === "gemini";
};

const isOpenAIStyleChannelType = (type: string | undefined): boolean => {
  return ["openai", "openai-audio", "openai-responses", "claude-to-openai"].includes(type || "");
};

const isAzureChannelType = (type: string | undefined): boolean => {
  return ["azure-openai", "azure-openai-audio", "azure-openai-responses"].includes(type || "");
};

const buildPrefixedEndpointPreview = (endpoint: string, requestPath: string, prefixToStrip = "/v1"): string => {
  const targetUrl = new URL(endpoint);
  const currentBasePath = trimSlashes(targetUrl.pathname);
  const normalizedPrefix = trimSlashes(prefixToStrip);
  const baseAlreadyContainsPrefix = normalizedPrefix.length > 0 && currentBasePath.endsWith(normalizedPrefix);
  const explicitBasePath = endpoint.endsWith("/");

  let normalizedRequestPath = requestPath;
  if ((baseAlreadyContainsPrefix || explicitBasePath) && normalizedRequestPath.startsWith(prefixToStrip)) {
    normalizedRequestPath = normalizedRequestPath.slice(prefixToStrip.length);
  }

  targetUrl.pathname = joinPath(currentBasePath, normalizedRequestPath);
  return targetUrl.toString();
};

const buildAzureEndpointPreview = (endpoint: string, requestPath: string): string => {
  const targetUrl = new URL(endpoint);
  const currentBasePath = trimSlashes(targetUrl.pathname);
  const normalizedRequestPath = requestPath.replace(/^\/v1/, "");
  const explicitBasePath = endpoint.endsWith("/");
  const azureBasePath = currentBasePath.endsWith("openai/v1")
    ? currentBasePath
    : currentBasePath.endsWith("openai")
      ? explicitBasePath
        ? currentBasePath
        : joinPath(currentBasePath, "v1")
      : explicitBasePath
        ? joinPath(currentBasePath, "openai")
        : joinPath(currentBasePath, "openai/v1");

  targetUrl.pathname = joinPath(azureBasePath, normalizedRequestPath);
  return targetUrl.toString();
};

const buildClaudeEndpointPreview = (endpoint: string, requestPath: string): string => {
  return buildPrefixedEndpointPreview(endpoint, requestPath);
};

const buildGeminiEndpointPreview = (endpoint: string, requestPath: string): string => {
  const targetUrl = new URL(endpoint);
  const currentBasePath = trimSlashes(targetUrl.pathname);
  const normalizedRequestPath = requestPath.replace(/^\/v1(?=\/|$)/, "");
  const geminiBasePath = currentBasePath.endsWith("v1beta/openai")
    ? currentBasePath
    : currentBasePath.endsWith("v1beta")
      ? joinPath(currentBasePath, "openai")
      : currentBasePath.endsWith("openai")
        ? currentBasePath
        : joinPath(currentBasePath, "v1beta/openai");

  targetUrl.pathname = joinPath(geminiBasePath, normalizedRequestPath);
  return targetUrl.toString();
};

const buildFallbackEndpointPreview = (endpoint: string, requestPath: string): string => {
  const normalizedEndpoint = endpoint.trim().replace(/\/+$/, "");
  return `${normalizedEndpoint}${requestPath}`;
};

const getChannelEndpointPlaceholder = (type: string | undefined): string => {
  switch (type) {
    case "gemini":
      return "https://generativelanguage.googleapis.com/v1beta/openai/";
    case "azure-openai":
    case "azure-openai-audio":
    case "azure-openai-responses":
      return "https://your-resource.openai.azure.com/";
    case "claude":
      return "https://api.anthropic.com/v1/";
    default:
      return "https://api.openai.com/v1/";
  }
};

const getChannelEndpointPreview = (type: string | undefined, endpoint: string): string => {
  const trimmedEndpoint = endpoint.trim();
  const requestPath = getChannelRequestPreviewPath(type);
  if (!trimmedEndpoint) {
    return requestPath;
  }

  try {
    if (type === "claude") {
      return buildClaudeEndpointPreview(trimmedEndpoint, requestPath);
    }

    if (isGeminiChannelType(type)) {
      return buildGeminiEndpointPreview(trimmedEndpoint, requestPath);
    }

    if (isAzureChannelType(type)) {
      return buildAzureEndpointPreview(trimmedEndpoint, requestPath);
    }

    if (isOpenAIStyleChannelType(type)) {
      return buildPrefixedEndpointPreview(trimmedEndpoint, requestPath);
    }
  } catch {
    return buildFallbackEndpointPreview(trimmedEndpoint, requestPath);
  }

  return buildFallbackEndpointPreview(trimmedEndpoint, requestPath);
};

export function Channels({ createMode = false, editRoute = false }: { createMode?: boolean; editRoute?: boolean }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { key: routeKey } = useParams<{ key: string }>();
  const isRouteEdit = editRoute && Boolean(routeKey);
  const [view, setView] = useState<"list" | "form">(createMode || isRouteEdit ? "form" : "list");
  const [editMode, setEditMode] = useState<EditMode>("form");
  const [modelEditorMode, setModelEditorMode] = useState<ModelEditorMode>("visual");
  const [editingKey, setEditingKey] = useState<string | null>(null);
  const [formData, setFormData] = useState<ChannelConfig>(createDefaultChannelFormData());
  const [channelKey, setChannelKey] = useState("");
  const [jsonValue, setJsonValue] = useState("");
  const [endpointRows, setEndpointRows] = useState<EndpointRow[]>([createEmptyEndpointRow("", "ep-1")]);
  const [visibleKeyIds, setVisibleKeyIds] = useState<Set<string>>(new Set());
  const [testingEndpointId, setTestingEndpointId] = useState<string | null>(null);
  const [resettingEndpointId, setResettingEndpointId] = useState<string | null>(null);
  const [endpointTestResults, setEndpointTestResults] = useState<Record<string, string>>({});
  const [modelRows, setModelRows] = useState<ModelRow[]>([createEmptyModelRow()]);
  const [modelJsonValue, setModelJsonValue] = useState("[]");
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<ChannelStatusFilter>("enabled");
  const [openMenu, setOpenMenu] = useState<string | null>(null);
  const [pendingDeleteKey, setPendingDeleteKey] = useState<string | null>(null);
  const [isFetchedModelsDialogOpen, setIsFetchedModelsDialogOpen] = useState(false);
  const [fetchedModelCandidates, setFetchedModelCandidates] = useState<FetchedModelCandidate[]>([]);
  const [selectedFetchedModelIds, setSelectedFetchedModelIds] = useState<string[]>([]);
  const [fetchedModelsSearchQuery, setFetchedModelsSearchQuery] = useState("");
  const [isDefaultParamsDialogOpen, setIsDefaultParamsDialogOpen] = useState(false);
  const [editingDefaultParamsRowIndex, setEditingDefaultParamsRowIndex] = useState<number | null>(null);
  const [defaultParamsJsonValue, setDefaultParamsJsonValue] = useState("");
  const [defaultParamsJsonError, setDefaultParamsJsonError] = useState<string | null>(null);
  const [detectResult, setDetectResult] = useState<string | null>(null);
  const [selectedPresetId, setSelectedPresetId] = useState<string | null>(null);
  const [savedSnapshot, setSavedSnapshot] = useState("");
  const [pendingClose, setPendingClose] = useState(false);
  const [healthByKey, setHealthByKey] = useState<Record<string, "ok" | "fail" | "unknown">>({});
  const [testingKey, setTestingKey] = useState<string | null>(null);
  const initializedRouteRef = useRef<string | null>(null);

  const { addToast } = useToast();
  const queryClient = useQueryClient();

  const modelEditorModeOptions = [
    { value: "visual" as const, label: t("common.visual") },
    { value: "json" as const, label: t("common.json") },
  ];
  const statusFilterOptions = [
    { value: "all" as const, label: t("channels.filterAll") },
    { value: "enabled" as const, label: t("channels.filterEnabled") },
    { value: "disabled" as const, label: t("channels.filterDisabled") },
  ];

  const applyModels = (models: ChannelModelMapping[]) => {
    const normalizedModels = normalizeModels(models);
    setFormData((prev) => ({ ...prev, models: normalizedModels }));
    setModelRows(buildRowsFromModels(normalizedModels));
    setModelJsonValue(serializeModels(normalizedModels));
  };

  const resolveCurrentModels = (): { models: ChannelModelMapping[]; error?: string } => {
    return modelEditorMode === "visual" ? parseModelsFromRows(modelRows) : parseModelsFromJson(modelJsonValue);
  };

  const getCurrentConfiguredModels = (): ChannelModelMapping[] => {
    const result = resolveCurrentModels();
    return result.error ? normalizeModels(formData.models) : result.models;
  };

  const loadFormConfig = (config: ChannelConfig, key = "") => {
    const normalizedConfig = normalizeChannelFormConfig(config);
    const rows = buildEndpointRows(normalizedConfig);
    const rowsFromModels = buildRowsFromModels(normalizedConfig.models || []);
    setSavedSnapshot(JSON.stringify({ c: normalizedConfig, k: key, e: rows, m: rowsFromModels, j: "" }));
    setFormData(normalizedConfig);
    setEndpointRows(rows);
    setVisibleKeyIds(new Set());
    setEndpointTestResults({});
    setModelRows(rowsFromModels);
    setModelJsonValue(serializeModels(normalizedConfig.models || []));
    setModelEditorMode("visual");
    return normalizedConfig;
  };

  const openChannelForEdit = useCallback((channel: Channel) => {
    setEditingKey(channel.key);
    setChannelKey(channel.key);
    const rawConfig = parseChannelValue(channel);
    const normalizedConfig = loadFormConfig(rawConfig, channel.key);
    setJsonValue(JSON.stringify(normalizedConfig, null, 2));
    setView("form");
  }, []);

  const { data, isLoading, isFetching, refetch } = useQuery({
    queryKey: ["channels"],
    queryFn: async () => {
      const response = await apiClient.getChannels();
      return response.data as Channel[];
    },
  });

  // Per-endpoint health for the channel being edited. Kept apart from the
  // form rows: a refetch only repaints badges, never the user's edits.
  // Silent on failure (older backend / no health rows yet) -> badges "Unknown".
  const endpointHealthQuery = useQuery({
    queryKey: ["endpoint-health", editingKey],
    enabled: Boolean(editingKey) && view === "form",
    retry: false,
    queryFn: async () => {
      const response = await apiClient.getEndpointHealth(editingKey as string);
      return (response.data || []) as EndpointHealth[];
    },
  });
  const endpointHealthById = useMemo(() => {
    const map = new Map<string, EndpointHealth>();
    (endpointHealthQuery.data || []).forEach((health) => map.set(health.endpoint_id, health));
    return map;
  }, [endpointHealthQuery.data]);

  useEffect(() => {
    const handleClick = () => setOpenMenu(null);
    document.addEventListener("click", handleClick);
    return () => document.removeEventListener("click", handleClick);
  }, []);

  const saveMutation = useMutation({
    mutationFn: async ({ key, config }: { key: string; config: ChannelConfig }) => {
      return apiClient.saveChannel(key, config);
    },
    onSuccess: (response: any, variables) => {
      const savedType = response?.data?.type;
      const expectedType = variables.config.type;
      queryClient.invalidateQueries({ queryKey: ["channels"] });
      if (savedType && expectedType && savedType !== expectedType && !response?.data?.auto_corrected) {
        addToast(t("channels.saveVerifyFailed", { type: savedType }), "error");
        return;
      }
      if (response?.data?.auto_corrected && savedType) {
        addToast(t("channels.autoCheckSetType", { type: savedType }), "success");
      }
      addToast(editingKey ? t("channels.updateSuccess") : t("channels.addSuccess"), "success");
      closeForm();
    },
    onError: (error: Error) => {
      addToast(t("common.saveFailed", { message: error.message }), "error");
    },
  });

  const deleteMutation = useMutation({
    mutationFn: async (key: string) => {
      return apiClient.deleteChannel(key);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["channels"] });
      addToast(t("channels.deleteSuccess"), "success");
    },
    onError: (error: Error) => {
      addToast(t("common.deleteFailed", { message: error.message }), "error");
    },
  });

  const duplicateMutation = useMutation({
    mutationFn: async (channel: Channel) => {
      const response = await apiClient.getChannels();
      const all = (response.data as Channel[] | undefined) || [];
      const fresh = all.find((item) => item.key === channel.key) || channel;
      const config = normalizeChannelFormConfig(parseChannelValue(fresh));
      const existingKeys = new Set(all.map((item) => item.key));
      let newKey = `${channel.key}-copy`;
      let suffix = 2;
      while (existingKeys.has(newKey)) { newKey = `${channel.key}-copy-${suffix}`; suffix += 1; }
      // Duplicates start disabled so they never take traffic by surprise.
      await apiClient.saveChannel(newKey, {
        ...config,
        name: `${config.name || channel.key} copy`,
        enabled: false,
        auto_detect: false,
      } as ChannelConfig);
      return newKey;
    },
    onSuccess: (newKey) => {
      queryClient.invalidateQueries({ queryKey: ["channels"] });
      addToast(`Channel duplicated as ${newKey} (disabled)`, "success");
    },
    onError: (error: Error) => addToast(`Duplicate failed: ${error.message}`, "error"),
  });

  const handleTestHealth = async (channel: Channel) => {
    setTestingKey(channel.key);
    try {
      const response: any = await apiClient.detectChannelApi({ channel_key: channel.key });
      const result = response?.data;
      const ok = result?.chat?.supported === true || result?.responses?.supported === true;
      const known = result?.chat?.supported !== undefined || result?.responses?.supported !== undefined;
      setHealthByKey((prev) => ({ ...prev, [channel.key]: ok ? "ok" : known ? "fail" : "unknown" }));
      addToast(
        ok
          ? `${channel.key} is reachable (chat ${result?.chat?.status ?? "?"}, responses ${result?.responses?.status ?? "?"})`
          : `${channel.key} did not answer the health probe`,
        ok ? "success" : "error",
      );
    } catch (error) {
      setHealthByKey((prev) => ({ ...prev, [channel.key]: "fail" }));
      addToast(`Health check failed: ${error instanceof Error ? error.message : "unknown error"}`, "error");
    } finally {
      setTestingKey(null);
    }
  };

  const toggleEnabledMutation = useMutation({
    mutationFn: async ({ channel, enabled }: { channel: Channel; enabled: boolean }) => {
      // Re-read the stored config first: saving the whole cached config
      // here could silently revert a just-saved edit such as channel type.
      let freshChannel = channel;
      try {
        const response = await apiClient.getChannels();
        const fresh = (response.data as Channel[] | undefined)?.find(
          (item) => item.key === channel.key,
        );
        if (fresh) freshChannel = fresh;
      } catch {
        // Fall back to the cached copy if the refresh fails.
      }
      const config = normalizeChannelFormConfig(parseChannelValue(freshChannel));
      return apiClient.saveChannel(channel.key, { ...config, enabled, auto_detect: false } as ChannelConfig);
    },
    onMutate: async ({ channel, enabled }) => {
      await queryClient.cancelQueries({ queryKey: ["channels"] });
      const previousChannels = queryClient.getQueryData<Channel[]>(["channels"]);

      queryClient.setQueryData<Channel[]>(["channels"], (current) => {
        if (!current) {
          return current;
        }

        return current.map((item) => {
          if (item.key !== channel.key) {
            return item;
          }

          const config = normalizeChannelFormConfig(parseChannelValue(item));
          return {
            ...item,
            value: buildChannelValue(item.value, { ...config, enabled }),
          };
        });
      });

      return { previousChannels };
    },
    onSuccess: (_, { enabled }) => {
      addToast(enabled ? t("channels.enabledToast") : t("channels.disabledToast"), "success");
    },
    onError: (error: Error, _variables, context) => {
      if (context?.previousChannels) {
        queryClient.setQueryData(["channels"], context.previousChannels);
      }
      addToast(t("channels.toggleFailed", { message: error.message }), "error");
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ["channels"] });
    },
  });

  const priorityMutation = useMutation({
    mutationFn: async ({ channel, weight }: { channel: Channel; weight: number }) => {
      let freshChannel = channel;
      try {
        const response = await apiClient.getChannels();
        const fresh = (response.data as Channel[] | undefined)?.find((item) => item.key === channel.key);
        if (fresh) freshChannel = fresh;
      } catch { /* fall back to cached copy */ }
      const config = normalizeChannelFormConfig(parseChannelValue(freshChannel));
      return apiClient.saveChannel(channel.key, {
        ...config,
        weight: normalizeChannelWeight(weight),
        auto_detect: false,
      } as ChannelConfig);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["channels"] });
      addToast("Priority updated — higher weight is tried first, lower weights are failover", "success");
    },
    onError: (error: Error) => addToast(error.message, "error"),
  });

  // Rows are the source of truth; formData mirrors endpoints + legacy
  // endpoint/api_keys so JSON mode, snapshots and saves stay in sync.
  const updateEndpointRows = (nextRows: EndpointRow[]) => {
    setEndpointRows(nextRows);
    const entries = endpointRowsToEntries(nextRows);
    const mirror = legacyEndpointMirror(entries);
    setFormData((prev) => ({
      ...prev,
      endpoints: entries,
      endpoint: mirror.endpoint,
      api_keys: mirror.api_keys,
    }));
  };

  const updateEndpointRow = (index: number, patch: Partial<EndpointRow>) => {
    updateEndpointRows(endpointRows.map((row, i) => (i === index ? { ...row, ...patch } : row)));
  };

  const addEndpointRow = () => {
    // Prefill the first row's URL: the common case is another key, same host.
    updateEndpointRows([...endpointRows, createEmptyEndpointRow(endpointRows[0]?.endpoint || "")]);
  };

  const removeEndpointRow = (index: number) => {
    const nextRows = endpointRows.filter((_, i) => i !== index);
    updateEndpointRows(nextRows.length > 0 ? nextRows : [createEmptyEndpointRow()]);
  };

  const moveEndpointRow = (index: number, direction: -1 | 1) => {
    const target = index + direction;
    if (target < 0 || target >= endpointRows.length) return;
    const nextRows = [...endpointRows];
    [nextRows[index], nextRows[target]] = [nextRows[target], nextRows[index]];
    updateEndpointRows(nextRows);
  };

  const firstEnabledEndpointRow = (): EndpointRow | undefined =>
    endpointRows.find((row) => row.enabled !== false && isCompleteEndpointRow(row));

  // Full config from the form: endpoints array plus legacy mirror fields.
  const buildFormConfig = (models: ChannelModelMapping[]): ChannelConfig =>
    normalizeChannelFormConfig({
      ...formData,
      api_key: undefined,
      endpoints: endpointRowsToEntries(endpointRows),
      models,
    });

  // Probe config pinned to one row (fetch-models / detect / per-endpoint test).
  const buildProbeConfig = (row: EndpointRow, models: ChannelModelMapping[]): ChannelConfig => ({
    ...buildFormConfig(models),
    endpoint: row.endpoint.trim(),
    api_keys: [row.api_key.trim()],
    endpoints: endpointRowsToEntries([row]),
  });

  const handleTestEndpoint = async (row: EndpointRow) => {
    if (!isCompleteEndpointRow(row)) {
      addToast("Add this endpoint's URL and API key before testing it", "error");
      return;
    }
    setTestingEndpointId(row.id);
    try {
      const modelResult = resolveCurrentModels();
      const config = buildProbeConfig(row, modelResult.error ? formData.models || [] : modelResult.models);
      const response: any = await apiClient.detectChannelApi({
        type: config.type,
        endpoint: config.endpoint,
        api_keys: config.api_keys,
        models: config.models,
      });
      const result = response?.data;
      const ok = result?.chat?.supported === true || result?.responses?.supported === true;
      const known = result?.chat?.supported !== undefined || result?.responses?.supported !== undefined;
      const label = row.label.trim() || row.endpoint.trim();
      const message = ok
        ? `${label} answered (chat ${result?.chat?.status ?? "?"}, responses ${result?.responses?.status ?? "?"})`
        : known
          ? `${label} did not answer the probe (chat ${result?.chat?.status ?? "?"}, responses ${result?.responses?.status ?? "?"})`
          : `${label} probe was inconclusive`;
      setEndpointTestResults((prev) => ({ ...prev, [row.id]: message }));
      addToast(message, ok ? "success" : "error");
      if (editingKey) queryClient.invalidateQueries({ queryKey: ["endpoint-health", editingKey] });
    } catch (error) {
      const message = `Endpoint test failed: ${error instanceof Error ? error.message : "unknown error"}`;
      setEndpointTestResults((prev) => ({ ...prev, [row.id]: message }));
      addToast(message, "error");
    } finally {
      setTestingEndpointId(null);
    }
  };

  const handleResetEndpointHealth = async (row: EndpointRow) => {
    if (!editingKey) return;
    setResettingEndpointId(row.id);
    try {
      await apiClient.resetEndpointHealth(editingKey, row.id);
      addToast(`Cooldown reset for ${row.label.trim() || row.endpoint.trim() || "endpoint"}`, "success");
      await endpointHealthQuery.refetch();
    } catch (error) {
      addToast(`Reset failed: ${error instanceof Error ? error.message : "unknown error"}`, "error");
    } finally {
      setResettingEndpointId(null);
    }
  };

  const applyPreset = (preset: ProviderPreset) => {
    setSelectedPresetId(preset.id);
    setFormData((prev) => ({ ...prev, type: preset.type, name: prev.name || preset.name }));
    // Preset fills the first endpoint row's URL, keeping its key/label.
    updateEndpointRows(
      endpointRows.length > 0
        ? endpointRows.map((row, i) => (i === 0 ? { ...row, endpoint: preset.endpoint } : row))
        : [createEmptyEndpointRow(preset.endpoint)],
    );
    if (!channelKey && preset.key) setChannelKey(preset.key);
    addToast(`${preset.label} preset applied — add your API key, then fetch models`, "success");
  };

  const fetchModelsMutation = useMutation({
    mutationFn: async (config: ChannelConfig) => {
      return apiClient.fetchChannelModels(config);
    },
    onSuccess: (response) => {
      const candidates = normalizeFetchedModelCandidates((response.data as ChannelModelMapping[]) || []);
      if (candidates.length === 0) {
        addToast(t("channels.noFetchedModels"), "error");
        return;
      }

      const currentModels = getCurrentConfiguredModels();
      setFetchedModelCandidates(candidates);
      setSelectedFetchedModelIds(buildInitialFetchedModelSelection(candidates, currentModels));
      setFetchedModelsSearchQuery("");
      setIsFetchedModelsDialogOpen(true);
    },
    onError: (error: Error) => {
      addToast(t("channels.fetchModelsFailed", { message: error.message }), "error");
    },
  });

  const detectMutation = useMutation({
    mutationFn: async (config: ChannelConfig) => {
      return apiClient.detectChannelApi(config);
    },
    onSuccess: (response: any) => {
      const result = response?.data;
      if (!result) return;
      const label = (probe: any) =>
        probe?.supported === true ? "✓" : probe?.supported === false ? "✗" : "?";
      setDetectResult(
        t("channels.autoCheckResult", {
          chat: `${label(result.chat)} (${result.chat?.status ?? 0})`,
          responses: `${label(result.responses)} (${result.responses?.status ?? 0})`,
        }),
      );
      if (result.recommended_type && result.recommended_type !== formData.type) {
        setFormData((prev) => ({
          ...prev,
          type: result.recommended_type as ChannelConfig["type"],
        }));
        addToast(t("channels.autoCheckSetType", { type: result.recommended_type }), "success");
      } else if (!result.recommended_type) {
        addToast(t("channels.autoCheckInconclusive"), "error");
      }
    },
    onError: (error: Error) => {
      addToast(error.message, "error");
    },
  });

  const handleAutoCheck = () => {
    const firstEnabled = firstEnabledEndpointRow();
    if (!firstEnabled) {
      addToast("Add an enabled endpoint with a URL and API key first", "error");
      return;
    }
    const modelResult = resolveCurrentModels();
    const config = buildProbeConfig(
      firstEnabled,
      modelResult.error ? formData.models || [] : modelResult.models,
    );
    setDetectResult(null);
    detectMutation.mutate(config);
  };

  const resetForm = useCallback(() => {
    const defaultConfig = createDefaultChannelFormData();
    const defaultRows = [createEmptyEndpointRow("", "ep-1")];
    setFormData(defaultConfig);
    setChannelKey("");
    setJsonValue("");
    setEndpointRows(defaultRows);
    setVisibleKeyIds(new Set());
    setEndpointTestResults({});
    setModelRows([createEmptyModelRow()]);
    setModelJsonValue("[]");
    setModelEditorMode("visual");
    setIsFetchedModelsDialogOpen(false);
    setFetchedModelCandidates([]);
    setSelectedFetchedModelIds([]);
    setFetchedModelsSearchQuery("");
    setIsDefaultParamsDialogOpen(false);
    setEditingDefaultParamsRowIndex(null);
    setDefaultParamsJsonValue("");
    setDefaultParamsJsonError(null);
    setEditingKey(null);
    setSelectedPresetId(null);
    setSavedSnapshot(JSON.stringify({ c: defaultConfig, k: "", e: defaultRows, m: [createEmptyModelRow()], j: "" }));
    setEditMode("form");
    setDetectResult(null);
  }, []);

  useEffect(() => {
    // Initialize the form ONCE per route. Depending on `data` here made every
    // background refetch (window focus, invalidation) reload the saved
    // config over the user's edits — deleted text reappeared.
    const routeId = createMode ? "create" : isRouteEdit ? `edit:${routeKey}` : "list";
    if (initializedRouteRef.current === routeId) return;
    if (createMode) {
      initializedRouteRef.current = routeId;
      resetForm();
      setView("form");
      return;
    }
    if (isRouteEdit) {
      if (isLoading) { setView("form"); return; }
      const targetChannel = data?.find((channel) => channel.key === routeKey);
      initializedRouteRef.current = routeId;
      if (!targetChannel) {
        resetForm(); setView("list");
        addToast(t("channels.notFound"), "error");
        navigate("/channels", { replace: true });
        return;
      }
      openChannelForEdit(targetChannel);
      return;
    }
    initializedRouteRef.current = routeId;
    resetForm();
    setView("list");
  }, [addToast, createMode, data, isLoading, isRouteEdit, navigate, openChannelForEdit, resetForm, routeKey, t]);

  const formSnapshot = JSON.stringify({ c: formData, k: channelKey, e: endpointRows, m: modelRows, j: editMode === "json" ? jsonValue : "" });
  const isDirty = view === "form" && savedSnapshot !== "" && formSnapshot !== savedSnapshot && !(editMode === "form" && formSnapshot.replace(/"j":""/, "") === savedSnapshot.replace(/"j":""/, ""));
  useEffect(() => {
    if (!isDirty) return;
    const guard = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    window.addEventListener("beforeunload", guard);
    return () => window.removeEventListener("beforeunload", guard);
  }, [isDirty]);
  const requestCloseForm = () => { if (isDirty) setPendingClose(true); else closeForm(); };
  const closeForm = () => {
    setPendingClose(false);
    resetForm();
    setView("list");

    if (createMode || isRouteEdit) {
      navigate("/channels", { replace: true });
    }
  };

  const handleAdd = () => {
    resetForm();
    navigate("/channels/new");
  };

  const handleEdit = (channel: Channel) => {
    navigate(`/channels/edit/${encodeURIComponent(channel.key)}`);
  };

  const handleDelete = (key: string) => setPendingDeleteKey(key);

  const handleToggleEnabled = (channel: Channel, enabled: boolean) => {
    toggleEnabledMutation.mutate({ channel, enabled });
  };

  const handleFetchModels = () => {
    const firstEnabled = firstEnabledEndpointRow();
    if (!formData.type || !firstEnabled) {
      addToast("Add an enabled endpoint with a URL and API key first", "error");
      return;
    }
    fetchModelsMutation.mutate(buildProbeConfig(firstEnabled, formData.models || []));
  };

  const filteredFetchedModelCandidates = useMemo(() => {
    const query = fetchedModelsSearchQuery.trim().toLowerCase();
    if (!query) {
      return fetchedModelCandidates;
    }

    return fetchedModelCandidates.filter((candidate) =>
      `${candidate.id} ${candidate.label}`.toLowerCase().includes(query),
    );
  }, [fetchedModelCandidates, fetchedModelsSearchQuery]);

  const toggleFetchedModelSelection = (modelId: string, checked: boolean) => {
    setSelectedFetchedModelIds((current) => {
      if (checked) {
        return current.includes(modelId) ? current : [...current, modelId];
      }

      return current.filter((item) => item !== modelId);
    });
  };

  const handleApplyFetchedModels = () => {
    const selectedIdSet = new Set(selectedFetchedModelIds);
    const currentModelsById = new Map(getCurrentConfiguredModels().map((model) => [model.id, model]));
    const selectedModels = fetchedModelCandidates
      .filter((candidate) => selectedIdSet.has(candidate.id))
      .map(
        (candidate) =>
          currentModelsById.get(candidate.id) || {
            id: candidate.id,
            name: candidate.id,
            enabled: true,
          },
      );

    if (selectedModels.length === 0) {
      addToast(t("channels.selectAtLeastOneModel"), "error");
      return;
    }

    applyModels(selectedModels);
    setIsFetchedModelsDialogOpen(false);
    addToast(t("channels.modelsApplied", { count: selectedModels.length }), "success");
  };

  const handleSave = () => {
    if (!channelKey) {
      addToast(t("channels.fillChannelKey"), "error");
      return;
    }

    let config: ChannelConfig;
    if (editMode === "form") {
      const modelResult = resolveCurrentModels();
      if (modelResult.error) {
        addToast(modelResult.error, "error");
        return;
      }
      if (!formData.name) {
        addToast(t("channels.fillRequired"), "error");
        return;
      }
      const endpointError = validateEndpointRows(endpointRows);
      if (endpointError) {
        addToast(endpointError, "error");
        return;
      }
      // endpoints[] plus legacy endpoint/api_keys mirror (see buildFormConfig).
      config = buildFormConfig(modelResult.models);
    } else {
      try {
        config = normalizeChannelFormConfig(JSON.parse(jsonValue));
      } catch {
        addToast(t("common.jsonFormatError"), "error");
        return;
      }

      if (!config.name) {
        addToast(t("channels.fillRequired"), "error");
        return;
      }
      const endpointError = validateEndpointRows(buildEndpointRows(config));
      if (endpointError) {
        addToast(endpointError, "error");
        return;
      }
      const validationError = validateModels(config.models || []);
      if (validationError) {
        addToast(validationError, "error");
        return;
      }
    }

    saveMutation.mutate({ key: channelKey, config });
  };

  const toggleEditMode = () => {
    if (editMode === "form") {
      const modelResult = resolveCurrentModels();
      if (modelResult.error) {
        addToast(modelResult.error, "error");
        return;
      }

      // JSON shows the endpoints array (plus legacy mirror fields).
      const nextJsonValue = JSON.stringify(buildFormConfig(modelResult.models), null, 2);
      if (!isDirty) {
        setSavedSnapshot((prev) => {
          try {
            return JSON.stringify({ ...JSON.parse(prev), j: nextJsonValue });
          } catch {
            return prev;
          }
        });
      }
      setJsonValue(nextJsonValue);
      setEditMode("json");
      return;
    }

    try {
      const config = normalizeChannelFormConfig(JSON.parse(jsonValue));
      const validationError = validateModels(config.models || []);
      if (validationError) {
        addToast(validationError, "error");
        return;
      }

      // Sentinel key keeps edited JSON dirty even before a channel key exists.
      loadFormConfig(config, isDirty ? "\u0000unsaved" : channelKey);
      setEditMode("form");
    } catch {
      addToast(t("common.jsonFormatError"), "error");
    }
  };

  const toggleModelEditorMode = () => {
    if (modelEditorMode === "visual") {
      const result = parseModelsFromRows(modelRows);
      if (result.error) {
        addToast(result.error, "error");
        return;
      }

      setModelJsonValue(serializeModels(result.models));
      setModelEditorMode("json");
      return;
    }

    const result = parseModelsFromJson(modelJsonValue);
    if (result.error) {
      addToast(result.error, "error");
      return;
    }

    applyModels(result.models);
    setModelEditorMode("visual");
  };

  const setModelEditorModeWithSync = (nextMode: ModelEditorMode) => {
    if (nextMode === modelEditorMode) {
      return;
    }

    toggleModelEditorMode();
  };

  const updateModelRowsState = (nextRows: ModelRow[]) => {
    const normalizedRows = ensureTrailingEmptyModelRow(nextRows);
    setModelRows(normalizedRows);
    const result = parseModelsFromRows(normalizedRows);
    if (!result.error) {
      setFormData((prev) => ({ ...prev, models: result.models }));
      setModelJsonValue(serializeModels(result.models));
    }
  };

  const updateModelRow = (index: number, field: "id" | "name", value: string) => {
    const nextRows = [...modelRows];
    const previousRow = nextRows[index] || createEmptyModelRow();
    const nextRow = {
      ...previousRow,
      [field]: value,
    };

    if (field === "id" && (!previousRow.name.trim() || previousRow.name.trim() === previousRow.id.trim())) {
      nextRow.name = value;
    }

    nextRows[index] = nextRow;
    updateModelRowsState(nextRows);
  };

  const closeDefaultParamsDialog = () => {
    setIsDefaultParamsDialogOpen(false);
    setEditingDefaultParamsRowIndex(null);
    setDefaultParamsJsonValue("");
    setDefaultParamsJsonError(null);
  };

  const openDefaultParamsDialog = (index: number) => {
    const row = modelRows[index];
    if (!row || isEmptyModelRow(row)) {
      return;
    }

    setEditingDefaultParamsRowIndex(index);
    setDefaultParamsJsonValue(formatDefaultParams(row.default_params));
    setDefaultParamsJsonError(null);
    setIsDefaultParamsDialogOpen(true);
  };

  const updateModelRowDefaultParams = (index: number, defaultParams?: JsonObject) => {
    const nextRows = [...modelRows];
    const row = nextRows[index];
    if (!row) {
      return;
    }

    nextRows[index] = {
      ...row,
      default_params: defaultParams,
    };
    updateModelRowsState(nextRows);
  };

  const handleFormatDefaultParamsJson = () => {
    const result = parseDefaultParamsJson(defaultParamsJsonValue);
    if (result.error) {
      setDefaultParamsJsonError(result.error);
      return;
    }

    setDefaultParamsJsonValue(formatDefaultParams(result.defaultParams));
    setDefaultParamsJsonError(null);
  };

  const handleSaveDefaultParams = () => {
    if (editingDefaultParamsRowIndex == null) {
      closeDefaultParamsDialog();
      return;
    }

    const result = parseDefaultParamsJson(defaultParamsJsonValue);
    if (result.error) {
      setDefaultParamsJsonError(result.error);
      return;
    }

    updateModelRowDefaultParams(editingDefaultParamsRowIndex, result.defaultParams);
    closeDefaultParamsDialog();
  };

  const removeModelRow = (index: number) => {
    const meaningfulRows = modelRows.filter((row) => !isEmptyModelRow(row));
    if (meaningfulRows.length === 0) {
      updateModelRowsState([createEmptyModelRow()]);
      return;
    }

    const nextRows = modelRows.filter((_, rowIndex) => rowIndex !== index);
    updateModelRowsState(nextRows);
  };

  const getTypeLabel = (type: string) => {
    return channelTypes.find((item) => item.value === type)?.label || type;
  };

  const normalizedSearchQuery = searchQuery.trim().toLowerCase();
  const filteredData = data?.filter((channel) => {
    const rawConfig = parseChannelValue(channel);
    const config = normalizeChannelFormConfig(rawConfig);

    const isEnabled = config.enabled !== false;
    if (statusFilter === "enabled" && !isEnabled) {
      return false;
    }
    if (statusFilter === "disabled" && isEnabled) {
      return false;
    }

    if (!normalizedSearchQuery) return true;

    return (
      config.name?.toLowerCase().includes(normalizedSearchQuery) ||
      channel.key.toLowerCase().includes(normalizedSearchQuery)
    );
  });
  const groupOrder = ["OpenAI", "Anthropic", "Google Gemini", "Azure OpenAI", "OpenAI-compatible"];
  const sortedFilteredData = [...(filteredData || [])].sort((a, b) => {
    const configA = normalizeChannelFormConfig(parseChannelValue(a));
    const configB = normalizeChannelFormConfig(parseChannelValue(b));
    const groupDiff = groupOrder.indexOf(providerGroupOf(configA)) - groupOrder.indexOf(providerGroupOf(configB));
    if (groupDiff !== 0) return groupDiff;
    return (configB.weight ?? 0) - (configA.weight ?? 0);
  });
  const firstEnabledRow = firstEnabledEndpointRow() || endpointRows.find((row) => row.endpoint.trim());
  const endpointPreview = getChannelEndpointPreview(formData.type, firstEnabledRow?.endpoint || "");
  const endpointValidationError = validateEndpointRows(endpointRows);
  const endpointPlaceholder = getChannelEndpointPlaceholder(formData.type);
  const formatCooldownUntil = (value: string | null): string => {
    if (!value) return "";
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return value;
    const time = date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    return date.toDateString() === new Date().toDateString()
      ? time
      : `${date.toLocaleDateString([], { month: "short", day: "numeric" })} ${time}`;
  };

  const renderEndpointHealthBadge = (row: EndpointRow) => {
    if (!editingKey) {
      return <span className="inline-flex whitespace-nowrap rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground">Not saved yet</span>;
    }
    const health = endpointHealthById.get(row.id);
    const status = health?.status || "unknown";
    const label = status === "healthy" ? "Healthy"
      : status === "cooling" ? `Cooling${health?.cooldown_until ? ` · until ${formatCooldownUntil(health.cooldown_until)}` : ""}`
      : status === "auth_failed" ? "Auth failed"
      : "Unknown";
    const titleParts = [
      health?.last_status != null ? `Last status: ${health.last_status}` : null,
      health?.last_error ? `Last error: ${health.last_error}` : null,
      health?.cooldown_until ? `Cooldown until: ${formatCooldownUntil(health.cooldown_until)}` : null,
      health?.updated_at ? `Updated: ${formatCooldownUntil(health.updated_at)}` : null,
    ].filter(Boolean);
    return (
      <span
        title={titleParts.join("\n") || undefined}
        className={cn("inline-flex whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-medium",
          status === "healthy" ? "bg-success-tint text-success"
          : status === "cooling" ? "bg-warning-tint text-warning"
          : status === "auth_failed" ? "bg-error-tint text-destructive"
          : "bg-muted text-muted-foreground")}
      >
        {label}
      </span>
    );
  };

  const renderModelSummaryBadge = (modelSummary: string, modelTooltipText: string, className: string) => {
    const badge = (
      <span
        className={cn(className, modelTooltipText && "cursor-help")}
        tabIndex={modelTooltipText ? 0 : undefined}
      >
        {modelSummary}
      </span>
    );

    if (!modelTooltipText) {
      return badge;
    }

    return (
      <Tooltip>
        <TooltipTrigger asChild>{badge}</TooltipTrigger>
        <TooltipContent className="max-w-sm whitespace-normal break-words leading-relaxed">
          {modelTooltipText}
        </TooltipContent>
      </Tooltip>
    );
  };

  if (view === "list") {
    return (
      <PageContainer
        title={t("channels.title")}
        description={t("channels.description")}
        actions={
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" onClick={() => refetch()} disabled={isFetching}>
              <RefreshCw className={cn("h-4 w-4", isFetching && "animate-spin")} />
            </Button>
            <Button size="sm" onClick={handleAdd}>
              <Plus className="h-4 w-4" />
              <span className="hidden sm:inline ml-1">{t("common.add")}</span>
            </Button>
          </div>
        }
      >
        {data && data.length > 0 && (
          <div className="mb-4 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div className="relative w-full max-w-sm">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
              <Input
                placeholder={t("channels.searchPlaceholder")}
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="pl-9"
              />
            </div>
            <ButtonGroup
              aria-label={t("channels.statusFilter")}
              value={statusFilter}
              options={statusFilterOptions}
              onValueChange={setStatusFilter}
              activeVariant="secondary"
              inactiveVariant="outline"
              className="grid w-full grid-cols-3 sm:inline-flex sm:w-auto"
              buttonClassName="h-9 rounded-sm px-3"
            />
          </div>
        )}

        {isLoading ? (
          <Card><div className="divide-y">{Array.from({ length: 4 }, (_, i) => (
            <div key={i} className="flex items-center gap-4 p-4">
              <div className="flex-1 space-y-2"><Skeleton className="h-4 w-40" /><Skeleton className="h-3 w-64 max-w-full" /></div>
              <Skeleton className="h-8 w-24" />
            </div>))}</div></Card>
        ) : !data || data.length === 0 ? (
          <Card>
            <CardContent className="flex flex-col items-center justify-center py-16 px-4">
              <div className="w-14 h-14 rounded-xl bg-primary/10 flex items-center justify-center mb-4">
                <LinkIcon className="h-7 w-7 text-primary" />
              </div>
              <h3 className="font-semibold text-lg mb-2">{t("channels.emptyTitle")}</h3>
              <p className="text-muted-foreground text-sm text-center max-w-sm mb-6">
                {t("channels.emptyDescription")}
              </p>
              <Button onClick={handleAdd} size="lg">
                <Plus className="h-4 w-4 mr-2" />
                {t("channels.addChannel")}
              </Button>
            </CardContent>
          </Card>
        ) : (
          <TooltipProvider delayDuration={120}>
            <Card>
            <div className="divide-y">
              {sortedFilteredData.map((channel, channelIndex) => {
                const rawConfig = parseChannelValue(channel);
                const config = normalizeChannelFormConfig(rawConfig);
                const models = config.models || [];
                const modelCount = models.length;
                const enabledModelCount = models.filter((model) => model.enabled !== false).length;
                const modelSummary =
                  enabledModelCount === modelCount
                    ? t("channels.modelCount", { count: modelCount })
                    : t("channels.modelCountPartial", { enabled: enabledModelCount, total: modelCount });
                const modelTooltipText = models
                  .map((model) => (model.name || model.id || "").trim())
                  .filter(Boolean)
                  .join(", ");
                const isMenuOpen = openMenu === channel.key;
                const isEnabled = config.enabled !== false;
                const isToggling =
                  toggleEnabledMutation.isPending && toggleEnabledMutation.variables?.channel.key === channel.key;
                const group = providerGroupOf(config);
                const previousGroup = channelIndex > 0
                  ? providerGroupOf(normalizeChannelFormConfig(parseChannelValue(sortedFilteredData[channelIndex - 1])))
                  : null;
                const healthLabel = healthByKey[channel.key] === "ok" ? "Healthy"
                  : healthByKey[channel.key] === "fail" ? "Health check failed"
                  : isEnabled ? "Enabled · not tested" : "Disabled";
                const modelChips = models.filter((model) => model.enabled !== false).slice(0, 3);
                const endpointCount = config.endpoints?.length || 0;

                return (
                  <>
                  {group !== previousGroup && (
                    <div key={`group-${group}`} className="flex items-center justify-between bg-muted/40 px-4 py-2">
                      <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{group}</span>
                      <span className="text-xs text-muted-foreground">
                        {sortedFilteredData.filter((item) => providerGroupOf(normalizeChannelFormConfig(parseChannelValue(item))) === group).length} channel(s) · higher priority tried first
                      </span>
                    </div>
                  )}
                  <div key={channel.key} className="p-4 hover:bg-muted/30 transition-colors">
                    <div className="md:hidden space-y-3">
                      <div className="flex items-start justify-between">
                        <div className="flex-1 min-w-0">
                          <div className="font-medium truncate">{config.name}</div>
                          <div className="text-xs text-muted-foreground font-mono mt-0.5">{channel.key}</div>
                        </div>
                        <div className="relative">
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-8 w-8"
                            onClick={(e) => {
                              e.stopPropagation();
                              setOpenMenu(isMenuOpen ? null : channel.key);
                            }}
                          >
                            <MoreHorizontal className="h-4 w-4" />
                          </Button>
                          {isMenuOpen && (
                            <div className="absolute right-0 top-full mt-1 w-40 bg-popover border rounded-lg shadow-lg py-1 z-10">
                              <button
                                className="w-full px-3 py-2 text-sm text-left hover:bg-muted flex items-center gap-2"
                                onClick={() => handleEdit(channel)}
                              >
                                <Pencil className="h-4 w-4" />
                                {t("common.edit")}
                              </button>
                              <button
                                className="w-full px-3 py-2 text-sm text-left hover:bg-muted flex items-center gap-2"
                                onClick={() => handleTestHealth(channel)}
                              >
                                <Activity className="h-4 w-4" />
                                Test health
                              </button>
                              <button
                                className="w-full px-3 py-2 text-sm text-left hover:bg-muted flex items-center gap-2"
                                onClick={() => duplicateMutation.mutate(channel)}
                              >
                                <Copy className="h-4 w-4" />
                                Duplicate
                              </button>
                              <button
                                className="w-full px-3 py-2 text-sm text-left hover:bg-muted flex items-center gap-2 text-destructive"
                                onClick={() => handleDelete(channel.key)}
                              >
                                <Trash2 className="h-4 w-4" />
                                {t("common.delete")}
                              </button>
                            </div>
                          )}
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 text-sm">
                        <span className="px-2 py-0.5 rounded bg-muted text-muted-foreground text-xs">
                          {getTypeLabel(config.type)}
                        </span>
                        {endpointCount > 1 && (
                          <span className="px-2 py-0.5 rounded bg-muted text-muted-foreground text-xs" title="Failover endpoints, tried in order">
                            {endpointCount} endpoints
                          </span>
                        )}
                        {renderModelSummaryBadge(
                          modelSummary,
                          modelTooltipText,
                          "px-2 py-0.5 rounded bg-primary/10 text-primary text-xs",
                        )}
                        <span className="px-2 py-0.5 rounded bg-warning/10 text-warning text-xs">
                          Priority {config.weight ?? 0}
                        </span>
                        <span className={cn("px-2 py-0.5 rounded text-xs",
                          healthByKey[channel.key] === "ok" ? "bg-success-tint text-success"
                          : healthByKey[channel.key] === "fail" ? "bg-error-tint text-destructive"
                          : "bg-muted text-muted-foreground")}>
                          {healthLabel}
                        </span>
                      </div>
                      {modelChips.length > 0 && (
                        <div className="flex flex-wrap gap-1">
                          {modelChips.map((model) => (
                            <span key={model.id} className="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground">{model.name || model.id}</span>
                          ))}
                          {models.length > modelChips.length && (
                            <span className="rounded bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground">+{models.length - modelChips.length} more</span>
                          )}
                        </div>
                      )}
                      <div className="flex items-center justify-between rounded-lg border bg-muted/20 px-3 py-2">
                        <div>
                          <div className="text-sm font-medium">{t("channels.runningStatus")}</div>
                          <div
                            className={cn(
                              "mt-1 text-xs font-medium",
                              isEnabled
                                ? "text-success"
                                : "text-warning",
                            )}
                          >
                            {isEnabled ? t("common.enabled") : t("common.disabled")}
                          </div>
                        </div>
                        <Switch
                          checked={isEnabled}
                          disabled={isToggling}
                          onCheckedChange={(checked) => handleToggleEnabled(channel, checked)}
                          aria-label={`${config.name || channel.key} ${t("channels.channelStatus")}`}
                        />
                      </div>
                    </div>

                    <div className="hidden md:flex md:items-center md:gap-4">
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2 font-medium">
                          <span
                            title={healthByKey[channel.key] === "ok" ? "Health check passed" : healthByKey[channel.key] === "fail" ? "Health check failed" : isEnabled ? "Enabled" : "Disabled"}
                            className={cn("h-2 w-2 shrink-0 rounded-full",
                              healthByKey[channel.key] === "ok" ? "bg-success"
                              : healthByKey[channel.key] === "fail" ? "bg-destructive"
                              : isEnabled ? "bg-success/70" : "bg-zinc-500")}
                          />
                          {config.name}
                        </div>
                        <div className="text-xs text-muted-foreground font-mono">{channel.key} · {healthLabel}</div>
                        {modelChips.length > 0 && (
                          <div className="mt-1 flex flex-wrap gap-1">
                            {modelChips.map((model) => (
                              <span key={model.id} className="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground">{model.name || model.id}</span>
                            ))}
                            {models.length > modelChips.length && (
                              <span className="rounded bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground">+{models.length - modelChips.length} more</span>
                            )}
                          </div>
                        )}
                      </div>
                      <div className="flex items-center gap-1">
                        <span className="px-2 py-1 rounded-md bg-muted text-muted-foreground text-xs font-medium whitespace-nowrap">
                          {getTypeLabel(config.type)}
                        </span>
                        {endpointCount > 1 && (
                          <span className="px-2 py-1 rounded-md bg-muted text-muted-foreground text-xs font-medium whitespace-nowrap" title="Failover endpoints, tried in order">
                            {endpointCount} endpoints
                          </span>
                        )}
                      </div>
                      <div className="w-40 text-sm text-muted-foreground truncate font-mono" title={config.endpoint}>
                        {(config.endpoint || "").replace(/^https?:\/\//, "").split("/")[0]}
                      </div>
                      <div className="text-xs text-center flex-shrink-0">
                        {renderModelSummaryBadge(
                          modelSummary,
                          modelTooltipText,
                          "text-primary bg-primary/10 px-3 h-6 rounded-full flex items-center justify-center",
                        )}
                      </div>
                      <div className="flex items-center gap-1 text-xs flex-shrink-0" title="Failover priority: higher is tried first">
                        <Button variant="ghost" size="sm" className="h-6 w-6 px-0" aria-label="Lower priority"
                          disabled={(config.weight ?? 0) <= 0 || priorityMutation.isPending}
                          onClick={() => priorityMutation.mutate({ channel, weight: (config.weight ?? 0) - 1 })}>−</Button>
                        <span className="text-warning bg-warning/10 px-2 h-6 rounded-full flex items-center justify-center font-medium">
                          P{config.weight ?? 0}
                        </span>
                        <Button variant="ghost" size="sm" className="h-6 w-6 px-0" aria-label="Raise priority"
                          disabled={(config.weight ?? 0) >= 5 || priorityMutation.isPending}
                          onClick={() => priorityMutation.mutate({ channel, weight: (config.weight ?? 0) + 1 })}>+</Button>
                      </div>
                      <div className="flex items-center justify-between gap-2 flex-shrink-0">
                        <Switch
                          checked={isEnabled}
                          disabled={isToggling}
                          onCheckedChange={(checked) => handleToggleEnabled(channel, checked)}
                          aria-label={`${config.name || channel.key} ${t("channels.channelStatus")}`}
                        />
                      </div>
                      <div className="flex items-center gap-1 flex-shrink-0">
                        <Button variant="ghost" className="w-8 h-8" size="sm" title="Test health"
                          disabled={testingKey === channel.key} onClick={() => handleTestHealth(channel)}>
                          <Activity className={cn("h-4 w-4", testingKey === channel.key && "animate-pulse text-primary")} />
                        </Button>
                        <Button variant="ghost" className="w-8 h-8" size="sm" title="Duplicate channel (starts disabled)"
                          disabled={duplicateMutation.isPending} onClick={() => duplicateMutation.mutate(channel)}>
                          <Copy className="h-4 w-4" />
                        </Button>
                        <Button variant="ghost" className="w-8 h-8" size="sm" title={t("common.edit")} onClick={() => handleEdit(channel)}>
                          <Pencil className="h-4 w-4" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          className="w-8 h-8 text-destructive hover:text-destructive"
                          onClick={() => handleDelete(channel.key)}
                        >
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      </div>
                    </div>
                  </div>
                  </>
                );
              })}
              {sortedFilteredData.length === 0 && (
                <div className="p-8 text-center text-muted-foreground">{t("channels.noMatchingChannels")}</div>
              )}
            </div>
            </Card>
          </TooltipProvider>
        )}
        <AlertDialog open={pendingDeleteKey !== null} onOpenChange={(open) => { if (!open) setPendingDeleteKey(null); }}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>{t("common.delete")}</AlertDialogTitle>
              <AlertDialogDescription>{t("channels.deleteConfirm")}</AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>{t("common.cancel")}</AlertDialogCancel>
              <AlertDialogAction onClick={() => { if (pendingDeleteKey) deleteMutation.mutate(pendingDeleteKey); setPendingDeleteKey(null); }}>
                {t("common.confirm")}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </PageContainer>
    );
  }

  if (isRouteEdit && isLoading && !editingKey) {
    return (
      <div className="p-4 md:p-6 lg:p-8 animate-in">
        <div className="max-w-4xl mx-auto flex items-center justify-center py-20">
          <div className="flex flex-col items-center gap-3">
            <div className="w-8 h-8 border-2 border-primary border-t-transparent rounded-full animate-spin" />
            <span className="text-sm text-muted-foreground">{t("channels.loadingChannel")}</span>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="p-4 md:p-6 lg:p-8 animate-in">
      <div className="max-w-4xl mx-auto">
        <div className="mb-6">
          <Button variant="ghost" size="sm" className="mb-3 -ml-2 text-muted-foreground" onClick={requestCloseForm}>
            <ArrowLeft className="h-4 w-4 mr-1" />
            {t("common.back")}
          </Button>
          <div className="flex items-center justify-between">
            <h1 className="text-2xl font-semibold tracking-tight">
              {editingKey ? t("channels.editChannel") : t("channels.addChannel")}
            </h1>
            <Button variant="outline" size="sm" onClick={toggleEditMode}>
              {editMode === "form" ? <FileJson className="h-4 w-4 mr-1" /> : <FileText className="h-4 w-4 mr-1" />}
              {editMode === "form" ? t("common.json") : t("common.form")}
            </Button>
          </div>
        </div>

        <div className="space-y-6">
          {!editingKey && editMode === "form" && (
            <Card>
              <CardContent className="p-5">
                <h3 className="text-base font-semibold">1 · Provider</h3>
                <p className="text-sm text-muted-foreground mb-4">
                  Pick a provider to prefill its type and endpoint. Then add your API key and fetch its models.
                </p>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                  {providerPresets.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => applyPreset(preset)}
                      aria-pressed={selectedPresetId === preset.id}
                      className={cn("min-h-11 rounded-lg border px-3 py-2.5 text-left transition-colors duration-150 hover:bg-surface-2",
                        selectedPresetId === preset.id ? "border-primary bg-primary-tint" : "bg-card")}
                    >
                      <span className="flex items-center justify-between text-sm font-medium">{preset.label}
                        {selectedPresetId === preset.id && <Check className="h-4 w-4 text-primary" />}</span>
                      <span className="mt-0.5 block break-all font-mono text-xs text-muted-foreground">{preset.host}</span>
                    </button>
                  ))}
                </div>
              </CardContent>
            </Card>
          )}
          <Card>
            <CardContent className="p-5">
              <h3 className="text-base font-semibold">2 · Connection</h3>
              <p className="mt-3 text-sm font-medium">{t("channels.channelKey")}</p>
              <p className="text-sm text-muted-foreground mb-4">{t("channels.channelKeyDesc")}</p>
              <Input
                value={channelKey}
                onChange={(e) => setChannelKey(e.target.value)}
                placeholder={t("channels.channelKeyPlaceholder")}
                disabled={!!editingKey}
                className="font-mono text-sm"
              />
            </CardContent>
          </Card>

          {editMode === "form" ? (
            <>
              <Card>
                <CardContent className="p-5">
                  <h3 className="mb-4 text-base font-semibold">{t("channels.basicInfo")}</h3>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div className="space-y-2">
                      <Label className="text-sm">
                        {t("channels.channelNameRequired")} <span className="text-destructive">*</span>
                      </Label>
                      <Input
                        value={formData.name}
                        onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                        placeholder={t("channels.channelNamePlaceholder")}
                      />
                    </div>
                    <div className="space-y-2">
                      <Label className="text-sm">
                        {t("channels.channelTypeRequired")} <span className="text-destructive">*</span>
                      </Label>
                      <div className="flex items-center gap-2">
                        <Select
                          value={formData.type}
                          onChange={(e) => setFormData({ ...formData, type: e.target.value as ChannelConfig["type"] })}
                        >
                          {channelTypes.map((type) => (
                            <option key={type.value} value={type.value}>
                              {type.label}
                            </option>
                          ))}
                        </Select>
                        <Button
                          type="button"
                          variant="outline"
                          onClick={handleAutoCheck}
                          disabled={detectMutation.isPending}
                          title={t("channels.autoCheckHint")}
                        >
                          <RefreshCw className={cn("h-4 w-4", detectMutation.isPending && "animate-spin")} />
                          Detect API type
                        </Button>
                      </div>
                      <p className="text-xs text-muted-foreground">Probes the upstream to check whether it speaks chat completions or the Responses API.</p>
                      {detectResult && (
                        <p role="status" className="rounded-lg bg-surface-2 px-3 py-2 text-xs">{detectResult}</p>
                      )}
                    </div>
                    <div className="space-y-2">
                      <Label className="text-sm">{t("channels.channelWeight")}</Label>
                      <ButtonGroup
                        aria-label={t("channels.channelWeight")}
                        value={normalizeChannelWeight(formData.weight)}
                        options={channelWeightOptions}
                        onValueChange={(value) =>
                          setFormData({
                            ...formData,
                            weight: normalizeChannelWeight(value),
                          })
                        }
                        className="flex h-10 items-center px-2 gap-1"
                        buttonClassName="rounded-sm w-8 h-6 data-[state=on]:bg-primary data-[state=on]:text-white"
                      />
                      <p className="text-xs text-muted-foreground">{t("channels.channelWeightHint")}</p>
                    </div>
                    <div className="space-y-2">
                      <Label className="text-sm">Traffic weight</Label>
                      <Input type="number" min="1" step="1" value={formData.traffic_weight ?? ""}
                        onChange={(e) => setFormData({ ...formData, traffic_weight: e.target.value === "" ? undefined : Math.max(1, Math.trunc(Number(e.target.value)) || 1) })}
                        onBlur={() => { if (!formData.traffic_weight) setFormData((prev) => ({ ...prev, traffic_weight: 1 })); }} />
                      <p className="text-xs text-muted-foreground">Share of traffic vs other channels at the same priority. 2 = twice the share of a channel weighted 1.</p>
                    </div>
                    <div className="">
                      <Label className="text-sm">{t("channels.channelStatus")}</Label>
                      <div className="h-10 flex items-center gap-3 mb-2 rounded-md px-3 border border-input hover:border-muted-foreground/30">
                        <span
                          className={cn(
                            "text-sm font-medium",
                            formData.enabled !== false
                              ? "text-success"
                              : "text-warning",
                          )}
                        >
                          {formData.enabled !== false ? t("common.enabled") : t("common.disabled")}
                        </span>
                        <Switch
                          checked={formData.enabled !== false}
                          onCheckedChange={(checked) => setFormData({ ...formData, enabled: checked })}
                          aria-label={t("channels.channelStatus")}
                        />
                      </div>
                      <p className="text-xs text-muted-foreground">{t("channels.channelStatusHint")}</p>
                    </div>
                  </div>
                </CardContent>
              </Card>

              <Card>
                <CardContent className="p-5">
                  <div className="mb-4 flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                    <div>
                      <h3 className="font-medium flex items-center gap-2">
                        <Globe className="h-4 w-4 text-muted-foreground" />
                        Endpoints &amp; keys <span className="text-destructive">*</span>
                      </h3>
                      <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
                        Tried in order, top first. On a 429, 401 or 403 the gateway switches to the
                        next enabled endpoint and puts the failed one on cooldown — its status and
                        cooldown-until time show here. Add a row per key or backup host.
                      </p>
                    </div>
                    <Button type="button" variant="outline" size="sm" onClick={addEndpointRow} className="shrink-0">
                      <Plus className="h-4 w-4" />
                      Add endpoint
                    </Button>
                  </div>
                  <div className="space-y-4">
                    <div className="space-y-2">
                      <div className="hidden px-3 text-xs font-medium text-muted-foreground lg:grid lg:grid-cols-[96px_minmax(0,1.15fr)_minmax(0,1fr)_44px_minmax(76px,auto)_auto] lg:gap-2">
                        <div>Label</div>
                        <div>Endpoint URL</div>
                        <div>API key</div>
                        <div className="text-center">On</div>
                        <div>Status</div>
                        <div className="text-right">Actions</div>
                      </div>
                      {endpointRows.map((row, index) => {
                        const health = editingKey ? endpointHealthById.get(row.id) : undefined;
                        const canReset = Boolean(editingKey) && (health?.status === "cooling" || health?.status === "auth_failed");
                        const keyVisible = visibleKeyIds.has(row.id);
                        const rowName = row.label.trim() || `Endpoint ${index + 1}`;
                        return (
                          <div key={row.id} className={cn("rounded-lg border p-3", row.enabled === false && "opacity-70")}>
                            <div className="grid grid-cols-1 gap-3 lg:grid-cols-[96px_minmax(0,1.15fr)_minmax(0,1fr)_44px_minmax(76px,auto)_auto] lg:items-center lg:gap-2">
                              <div className="space-y-1.5 lg:space-y-0">
                                <Label className="text-xs text-muted-foreground lg:sr-only">Label</Label>
                                <Input
                                  value={row.label}
                                  onChange={(e) => updateEndpointRow(index, { label: e.target.value })}
                                  placeholder={`Endpoint ${index + 1}`}
                                  aria-label={`${rowName} label`}
                                  className="text-sm"
                                />
                              </div>
                              <div className="space-y-1.5 lg:space-y-0">
                                <Label className="text-xs text-muted-foreground lg:sr-only">Endpoint URL</Label>
                                <Input
                                  value={row.endpoint}
                                  onChange={(e) => updateEndpointRow(index, { endpoint: e.target.value })}
                                  placeholder={endpointPlaceholder}
                                  aria-label={`${rowName} endpoint URL`}
                                  className="font-mono text-sm"
                                />
                              </div>
                              <div className="space-y-1.5 lg:space-y-0">
                                <Label className="text-xs text-muted-foreground lg:sr-only">API key</Label>
                                <div className="relative">
                                  <Input
                                    type={keyVisible ? "text" : "password"}
                                    value={row.api_key}
                                    onChange={(e) => updateEndpointRow(index, { api_key: e.target.value })}
                                    placeholder="sk-xxx"
                                    aria-label={`${rowName} API key`}
                                    autoComplete="off"
                                    className="pr-10 font-mono text-sm"
                                  />
                                  <Button
                                    type="button"
                                    variant="ghost"
                                    size="icon"
                                    className="absolute right-0.5 top-1/2 h-8 w-8 -translate-y-1/2 text-muted-foreground"
                                    title={keyVisible ? "Hide API key" : "Show API key"}
                                    aria-label={`${keyVisible ? "Hide" : "Show"} ${rowName} API key`}
                                    onClick={() => setVisibleKeyIds((prev) => {
                                      const next = new Set(prev);
                                      if (next.has(row.id)) next.delete(row.id); else next.add(row.id);
                                      return next;
                                    })}
                                  >
                                    {keyVisible ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                                  </Button>
                                </div>
                              </div>
                              <div className="flex items-center gap-2 lg:justify-center">
                                <span className="text-xs text-muted-foreground lg:sr-only">Enabled</span>
                                <Switch
                                  checked={row.enabled !== false}
                                  onCheckedChange={(checked) => updateEndpointRow(index, { enabled: checked })}
                                  aria-label={`${rowName} enabled`}
                                />
                              </div>
                              <div className="flex items-center gap-2">
                                <span className="text-xs text-muted-foreground lg:sr-only">Status</span>
                                {renderEndpointHealthBadge(row)}
                              </div>
                              <div className="flex items-center gap-0.5 lg:justify-end">
                                <Button
                                  type="button" variant="ghost" size="icon" className="h-8 w-8"
                                  title="Test this endpoint" aria-label={`Test ${rowName}`}
                                  disabled={testingEndpointId === row.id}
                                  onClick={() => handleTestEndpoint(row)}
                                >
                                  <Activity className={cn("h-4 w-4", testingEndpointId === row.id && "animate-pulse text-primary")} />
                                </Button>
                                {canReset && (
                                  <Button
                                    type="button" variant="ghost" size="icon" className="h-8 w-8"
                                    title="Reset cooldown" aria-label={`Reset cooldown for ${rowName}`}
                                    disabled={resettingEndpointId === row.id}
                                    onClick={() => handleResetEndpointHealth(row)}
                                  >
                                    <RotateCcw className={cn("h-4 w-4", resettingEndpointId === row.id && "animate-spin")} />
                                  </Button>
                                )}
                                <Button
                                  type="button" variant="ghost" size="icon" className="h-8 w-8"
                                  title="Move up (tried earlier)" aria-label={`Move ${rowName} up`}
                                  disabled={index === 0}
                                  onClick={() => moveEndpointRow(index, -1)}
                                >
                                  <ChevronUp className="h-4 w-4" />
                                </Button>
                                <Button
                                  type="button" variant="ghost" size="icon" className="h-8 w-8"
                                  title="Move down (tried later)" aria-label={`Move ${rowName} down`}
                                  disabled={index === endpointRows.length - 1}
                                  onClick={() => moveEndpointRow(index, 1)}
                                >
                                  <ChevronDown className="h-4 w-4" />
                                </Button>
                                <Button
                                  type="button" variant="ghost" size="icon"
                                  className="h-8 w-8 text-destructive hover:bg-error-tint hover:text-destructive"
                                  title="Remove endpoint" aria-label={`Remove ${rowName}`}
                                  onClick={() => removeEndpointRow(index)}
                                >
                                  <Trash2 className="h-4 w-4" />
                                </Button>
                              </div>
                            </div>
                            {(health?.last_error || endpointTestResults[row.id]) && (
                              <div className="mt-2 space-y-0.5 text-xs text-muted-foreground">
                                {health?.last_error && (
                                  <p className="break-all" title={health.last_error}>
                                    Last error{health.last_status != null ? ` (${health.last_status})` : ""}: {health.last_error}
                                  </p>
                                )}
                                {endpointTestResults[row.id] && <p role="status">{endpointTestResults[row.id]}</p>}
                              </div>
                            )}
                          </div>
                        );
                      })}
                      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                        <p className="text-xs text-muted-foreground">
                          {t("channels.apiEndpointPreview", { preview: endpointPreview || formData.type })}
                          {firstEnabledRow ? " (first enabled endpoint)" : ""}
                        </p>
                        <Button type="button" variant="outline" size="sm" onClick={addEndpointRow}>
                          <Plus className="h-4 w-4" />
                          Add endpoint
                        </Button>
                      </div>
                      {endpointValidationError && (
                        <p
                          role={endpointRows.some((row) => !isEmptyEndpointRow(row)) ? "alert" : undefined}
                          className={cn("rounded-lg px-3 py-2 text-sm",
                            endpointRows.some((row) => !isEmptyEndpointRow(row))
                              ? "bg-warning-tint text-warning"
                              : "bg-muted text-muted-foreground")}
                        >
                          {endpointValidationError}
                        </p>
                      )}
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      <label className="flex items-start gap-3 p-4 rounded-lg border bg-muted/30 cursor-pointer">
                        <Checkbox
                          className="mt-0.5"
                          checked={formData.auto_retry ?? true}
                          onCheckedChange={(checked) => setFormData({ ...formData, auto_retry: checked })}
                        />
                        <div>
                          <div className="text-sm font-medium">{t("channels.autoRetry")}</div>
                          <p className="mt-1 text-xs text-muted-foreground">{t("channels.autoRetryHint")}</p>
                        </div>
                      </label>
                      <label className="flex items-start gap-3 p-4 rounded-lg border bg-muted/30 cursor-pointer">
                        <Checkbox
                          className="mt-0.5"
                          checked={formData.auto_rotate ?? true}
                          onCheckedChange={(checked) => setFormData({ ...formData, auto_rotate: checked })}
                        />
                        <div>
                          <div className="text-sm font-medium">{t("channels.autoRotate")}</div>
                          <p className="mt-1 text-xs text-muted-foreground">{t("channels.autoRotateHint")}</p>
                        </div>
                      </label>
                    </div>
                  </div>
                </CardContent>
              </Card>

              <Card>
                <CardContent className="p-5">
                  <div className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between mb-4">
                    <div>
                      <h3 className="font-medium flex items-center gap-2">
                        <Cpu className="h-4 w-4 text-muted-foreground" />
                        {t("channels.modelConfig")}
                      </h3>
                      <p className="text-sm text-muted-foreground">{t("channels.modelConfigDesc")}</p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <ButtonGroup
                        aria-label={t("channels.modelConfig")}
                        value={modelEditorMode}
                        options={modelEditorModeOptions}
                        onValueChange={setModelEditorModeWithSync}
                        activeVariant="secondary"
                      />
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={handleFetchModels}
                        disabled={fetchModelsMutation.isPending}
                      >
                        <RefreshCw className={cn("h-4 w-4", fetchModelsMutation.isPending && "animate-spin")} />
                        {fetchModelsMutation.isPending ? "Fetching…" : `Fetch models${modelRows.filter((r) => r.id.trim()).length ? ` (${modelRows.filter((r) => r.id.trim()).length} configured)` : ""}`}
                      </Button>
                    </div>
                  </div>

                  {(() => { const names = modelRows.map((r) => (r.name || r.id).trim()).filter(Boolean); const dup = names.filter((n, i) => names.indexOf(n) !== i); return dup.length ? <p role="alert" className="mb-3 rounded-lg bg-warning-tint px-3 py-2 text-sm text-warning">Duplicate client model name: {[...new Set(dup)].join(", ")}. Clients can only reach one of them.</p> : null; })()}
                  {modelEditorMode === "visual" ? (
                    <TooltipProvider delayDuration={120}>
                      <div className="space-y-2">
                        <div className="hidden md:grid md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_50px_100px] md:gap-2 text-xs font-medium text-muted-foreground">
                          <div>Upstream model (provider receives)</div>
                          <div>Model name (clients send) →</div>
                          <div className="text-center">{t("channels.defaultParams")}</div>
                          <div className="text-center">{t("channels.modelStatusDelete")}</div>
                        </div>
                        {modelRows.map((row, index) => {
                          const canDelete = !isEmptyModelRow(row);
                          const defaultParamsCount = getDefaultParamsCount(row.default_params);
                          const defaultParamsLabel =
                            defaultParamsCount > 0
                              ? t("channels.defaultParamsConfigured", { count: defaultParamsCount })
                              : t("channels.defaultParamsEmpty");

                          return (
                            <div
                              key={index}
                              className="grid grid-cols-1 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_50px_100px] gap-2"
                            >
                              <Input
                                value={row.id}
                                onChange={(e) => updateModelRow(index, "id", e.target.value)}
                                placeholder="Upstream model, e.g. deployment-name" aria-label="Upstream model (provider receives)"
                                className="text-sm"
                              />
                              <Input
                                value={row.name}
                                onChange={(e) => updateModelRow(index, "name", e.target.value)}
                                placeholder="Client model name (defaults to upstream)" aria-label="Model name (clients send)"
                                className="text-sm"
                              />
                              <div className="flex h-10 items-center justify-center">
                                <Tooltip>
                                  <TooltipTrigger asChild>
                                    <Button
                                      type="button"
                                      variant="ghost"
                                      size="icon"
                                      className={cn(
                                        "h-10 w-10 border border-transparent bg-transparent text-muted-foreground",
                                        defaultParamsCount > 0 && "text-success bg-success-tint hover:bg-success-tint",
                                      )}
                                      onClick={() => openDefaultParamsDialog(index)}
                                      disabled={!canDelete}
                                      aria-label={defaultParamsLabel}
                                    >
                                      <SlidersHorizontal />
                                    </Button>
                                  </TooltipTrigger>
                                  <TooltipContent>{defaultParamsLabel}</TooltipContent>
                                </Tooltip>
                              </div>
                              <div className="flex h-10 items-center justify-center gap-2">
                                <Switch
                                  checked={row.enabled !== false}
                                  onCheckedChange={(checked) => {
                                    const nextRows = [...modelRows];
                                    nextRows[index] = { ...row, enabled: checked };
                                    updateModelRowsState(nextRows);
                                  }}
                                  disabled={!canDelete}
                                  aria-label={`${row.name || row.id || index}`}
                                />
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="icon"
                                  className="h-10 w-10 text-destructive hover:bg-error-tint hover:text-destructive justify-self-start md:justify-self-center" aria-label="Delete model row" title="Delete model row"
                                  onClick={() => removeModelRow(index)}
                                  disabled={!canDelete}
                                >
                                  <Trash2 className="h-4 w-4" />
                                </Button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </TooltipProvider>
                  ) : (
                    <div className="space-y-2">
                      <Textarea
                        value={modelJsonValue}
                        onChange={(e) => setModelJsonValue(e.target.value)}
                        rows={12}
                        className="font-mono text-sm"
                        placeholder='[{"id":"your-upstream-model","name":"your-model","enabled":true,"default_params":{"temperature":0.7}}]'
                      />
                      {(() => { try { JSON.parse(modelJsonValue || "[]"); return <p className="text-xs text-muted-foreground">{t("channels.modelJsonStructure")}</p>; } catch (e) { return <p role="alert" className="text-xs text-destructive">Invalid JSON: {e instanceof Error ? e.message : "parse error"}</p>; } })()}
                    </div>
                  )}
                </CardContent>
              </Card>
            </>
          ) : (
            <Card>
              <CardContent className="p-5">
                <h3 className="font-medium mb-4">{t("channels.jsonConfig")}</h3>
                <Textarea
                  value={jsonValue}
                  onChange={(e) => setJsonValue(e.target.value)}
                  rows={18}
                  className="font-mono text-sm"
                  placeholder='{"name":"Azure OpenAI","type":"azure-openai","endpoint":"https://example.openai.azure.com/","endpoints":[{"id":"ep-1","label":"Primary","endpoint":"https://example.openai.azure.com/","api_key":"sk-1","enabled":true},{"id":"ep-2","label":"Backup","endpoint":"https://backup.example.com/","api_key":"sk-2","enabled":true}],"enabled":true,"weight":0,"api_keys":["sk-1","sk-2"],"auto_retry":true,"auto_rotate":true,"models":[{"id":"your-upstream-model","name":"your-model","enabled":true,"default_params":{"temperature":0.7}}]}'
                />
              </CardContent>
            </Card>
          )}

          <Dialog
            open={isDefaultParamsDialogOpen}
            onOpenChange={(open) => {
              if (open) {
                setIsDefaultParamsDialogOpen(true);
                return;
              }
              closeDefaultParamsDialog();
            }}
          >
            <DialogContent className="max-w-2xl">
              <DialogHeader>
                <DialogTitle>{t("channels.defaultParamsDialogTitle")}</DialogTitle>
                <DialogDescription>{t("channels.defaultParamsDialogDesc")}</DialogDescription>
              </DialogHeader>

              <div className="space-y-3">
                <Textarea
                  value={defaultParamsJsonValue}
                  onChange={(event) => {
                    setDefaultParamsJsonValue(event.target.value);
                    if (defaultParamsJsonError) {
                      setDefaultParamsJsonError(null);
                    }
                  }}
                  rows={12}
                  className="font-mono text-sm"
                  placeholder={t("channels.defaultParamsPlaceholder")}
                />
                {defaultParamsJsonError && <p className="text-sm text-destructive">{defaultParamsJsonError}</p>}
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                  <Button type="button" variant="outline" onClick={handleFormatDefaultParamsJson}>
                    <FileJson className="h-4 w-4" />
                    {t("channels.formatJson")}
                  </Button>
                  <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                    <Button type="button" variant="outline" onClick={closeDefaultParamsDialog}>
                      {t("common.cancel")}
                    </Button>
                    <Button type="button" onClick={handleSaveDefaultParams}>
                      {t("common.save")}
                    </Button>
                  </div>
                </div>
              </div>
            </DialogContent>
          </Dialog>

          <Dialog open={isFetchedModelsDialogOpen} onOpenChange={setIsFetchedModelsDialogOpen}>
            <DialogContent className="max-w-3xl">
              <DialogHeader>
                <DialogTitle>{t("channels.selectModelsTitle")}</DialogTitle>
                <DialogDescription>{t("channels.selectModelsDesc")}</DialogDescription>
              </DialogHeader>

              <div className="space-y-4">
                <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
                  <div className="relative flex-1">
                    <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                    <Input
                      value={fetchedModelsSearchQuery}
                      onChange={(event) => setFetchedModelsSearchQuery(event.target.value)}
                      placeholder={t("channels.searchModelPlaceholder")}
                      className="pl-9"
                    />
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs text-muted-foreground">
                      {t("channels.selectedCount", {
                        selected: selectedFetchedModelIds.length,
                        total: fetchedModelCandidates.length,
                      })}
                    </span>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() =>
                        setSelectedFetchedModelIds(fetchedModelCandidates.map((candidate) => candidate.id))
                      }
                    >
                      {t("common.selectAll")}
                    </Button>
                    <Button type="button" variant="outline" size="sm" onClick={() => setSelectedFetchedModelIds([])}>
                      {t("common.clearAll")}
                    </Button>
                  </div>
                </div>

                <div className="max-h-[55vh] overflow-y-auto rounded-lg border">
                  {filteredFetchedModelCandidates.length > 0 ? (
                    <div className="divide-y">
                      {filteredFetchedModelCandidates.map((candidate) => {
                        const checked = selectedFetchedModelIds.includes(candidate.id);

                        return (
                          <label
                            key={candidate.id}
                            className="flex cursor-pointer items-start gap-3 px-4 py-3 transition-colors hover:bg-muted/30"
                          >
                            <Checkbox
                              className="mt-0.5"
                              checked={checked}
                              onCheckedChange={(nextChecked) => toggleFetchedModelSelection(candidate.id, nextChecked)}
                            />
                            <div className="min-w-0 flex-1">
                              <div className="font-mono text-sm text-foreground break-all">{candidate.id}</div>
                              {candidate.label !== candidate.id && (
                                <div className="mt-1 text-xs text-muted-foreground break-all">{candidate.label}</div>
                              )}
                            </div>
                          </label>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="px-4 py-12 text-center text-sm text-muted-foreground">
                      {t("channels.noMatchingModels")}
                    </div>
                  )}
                </div>

                <div className="flex items-center justify-end gap-3">
                  <Button type="button" variant="outline" onClick={() => setIsFetchedModelsDialogOpen(false)}>
                    {t("common.cancel")}
                  </Button>
                  <Button type="button" onClick={handleApplyFetchedModels}>
                    {t("channels.applyModels")}
                  </Button>
                </div>
              </div>
            </DialogContent>
          </Dialog>

          <StickySaveBar dirty={isDirty}>
            <Button variant="outline" onClick={requestCloseForm}>{t("common.cancel")}</Button>
            <Button onClick={handleSave} loading={saveMutation.isPending}>
              {!saveMutation.isPending && <Check className="h-4 w-4" />}
              {saveMutation.isPending ? t("common.saving") : t("channels.saveChannel")}
            </Button>
          </StickySaveBar>
          <AlertDialog open={pendingClose} onOpenChange={setPendingClose}>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>Discard unsaved changes?</AlertDialogTitle>
                <AlertDialogDescription>This channel has unsaved changes. Leaving now will lose them.</AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>Keep editing</AlertDialogCancel>
                <AlertDialogAction onClick={closeForm}>Discard changes</AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </div>
      </div>
    </div>
  );
}
