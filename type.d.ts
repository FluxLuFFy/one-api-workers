type Variables = {
    lang: string | undefined | null
}

type AnalyticsEngineDataPoint = {
    blobs?: string[];
    doubles?: number[];
    indexes?: string[];
}

interface AnalyticsEngineDataset {
    writeDataPoint: (point: AnalyticsEngineDataPoint) => void;
    writeDataPoints?: (points: AnalyticsEngineDataPoint[]) => void;
}

type R2ObjectBodyLike = {
    text: () => Promise<string>;
};

type R2BucketLike = {
    get: (key: string) => Promise<R2ObjectBodyLike | null>;
    head: (key: string) => Promise<unknown | null>;
    put: (key: string, value: string, options?: { httpMetadata?: { contentType?: string } }) => Promise<unknown>;
    delete: (key: string) => Promise<void>;
    list: (options?: { prefix?: string; cursor?: string }) => Promise<{
        objects: Array<{ key: string }>;
        truncated: boolean;
        cursor?: string;
    }>;
};

type CloudflareBindings = {
    DB: D1Database;
    // R2 bucket holding channel/token/settings config (see src/storage/r2-config.ts)
    CONFIG_R2: R2BucketLike;
    ASSETS: Fetcher;
    ADMIN_TOKEN: string;
    CF_API_TOKEN?: string;
    CF_ACCOUNT_ID?: string;
    FRONTEND_DEV_SERVER_URL?: string;
    USAGE_ANALYTICS?: AnalyticsEngineDataset;
    USAGE_ANALYTICS_DATASET?: string;
    DISABLE_ANALYTICS_QUERIES?: string;
    // 管理端 API 允许的跨域来源（逗号分隔），未设置时仅允许同源访问
    ADMIN_CORS_ORIGINS?: string;
}

type HonoCustomType = {
    "Bindings": CloudflareBindings;
    "Variables": Variables;
}

// 数据库表行的基础结构
type BaseDbRow = {
    created_at: string;
    updated_at: string;
}

// channel_config 表的行结构
type ChannelConfigRow = BaseDbRow & {
    key: string;
    value: string; // JSON 字符串，解析后为 ChannelConfig 类型
}

// api_token 表的行结构
type ApiTokenRow = BaseDbRow & {
    key: string;
    value: string; // JSON 字符串，解析后为 ApiTokenData 类型
    usage: number; // 原始计费单位整数
}

type ChannelType =
    | "azure-openai"
    | "openai"
    | "gemini"
    | "azure-openai-audio"
    | "openai-audio"
    | "claude"
    | "claude-to-openai"
    | "openai-responses"
    | "azure-openai-responses"
    | undefined
    | null;

type ChannelModelMapping = {
    id: string;
    name: string;
    enabled?: boolean;
    default_params?: Record<string, unknown>;
}

type ChannelEndpoint = {
    id: string;
    label?: string;
    endpoint: string; // base URL for this upstream
    api_key: string; // key paired with this endpoint
    enabled?: boolean;
}

type ChannelConfig = {
    name: string;
    type: ChannelType;
    endpoint: string; // legacy: first enabled endpoint URL
    endpoints?: ChannelEndpoint[]; // multi-endpoint failover list, tried in order
    enabled?: boolean;
    weight?: number; // priority tier P0-P5, higher tried first
    traffic_weight?: number; // weighted share within same priority tier
    api_key?: string;
    api_keys?: string[];
    auto_retry?: boolean;
    auto_rotate?: boolean;
    models?: ChannelModelMapping[];
    supported_models?: string[];
    deployment_mapper?: Record<string, string>;
    model_pricing?: Record<string, ModelPricing>;
}

type ChannelConfigMap = {
    [key: string]: ChannelConfig;
}

type OpenAIResponse = {
    usage?: Usage
}

type Usage = {
    prompt_tokens?: number,
    completion_tokens?: number,
    total_tokens?: number,
    cached_tokens?: number,
    cache_creation_tokens?: number,
}

type oawKeyPayload = {
    channel_key: string;
    multipler: number | undefined | null;
}

type CommonResponse = {
    success?: boolean;
    message?: string;
    data?: any;
}

type PricingBillingMode = "volume" | "request";

// Canonical units: volume prices are USD per 1M tokens; request-mode
// prices are USD per request. Raw quota units (1e9 = $1) stay internal.
type ModelPricing = {
    billingMode?: PricingBillingMode;
    input?: number;
    output?: number;
    cache?: number; // cache-read price, USD / 1M tokens
    cacheCreation?: number; // cache-write price, USD / 1M tokens
    source?: "manual" | "auto";
    // 兼容旧版独立按次收费配置
    request?: number;
}

type BillingConfig = {
    displayDecimals: number;
}

type AdminSecurityConfig = {
    enabled: boolean;
    telegramBotToken: string;
    telegramChatId: string;
    verifiedFingerprint: string;
    verifiedAt: string | null;
}

type ApiDocsConfig = {
    enabled: boolean;
}

type SystemConfig = BillingConfig & {
    adminSecurity: AdminSecurityConfig;
    apiDocs: ApiDocsConfig;
}

type ApiTokenData = {
    name: string;
    channel_keys: string[];
    total_quota: number; // 原始计费单位整数，-1 表示无限额度
    rate_limit_rpm?: number;
    rate_limit_tpm?: number;
    budget_daily_usd?: number;
    budget_monthly_usd?: number;
    alert_webhook_url?: string;
    cache_enabled?: boolean;
    max_output_tokens?: number;
    allowed_models?: string[];
    blocked_models?: string[];
}

type RequestTrackingState = {
    retryCount: number;
    upstreamStatus?: number;
    errorSummary?: string;
}

type AdminLoginChallengeRow = BaseDbRow & {
    id: string;
    code_hash: string;
    expires_at: string;
    attempts: number;
    max_attempts: number;
    request_ip: string;
    request_country: string;
    request_region: string;
    request_city: string;
    request_colo: string;
    request_timezone: string;
}

type AdminSessionRow = BaseDbRow & {
    token_hash: string;
    expires_at: string;
    last_used_at: string;
}
