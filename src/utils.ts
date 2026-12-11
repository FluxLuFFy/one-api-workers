import { Context } from "hono";
import { normalizeChannelConfig } from "./channel-config";
import { getSettingFromR2, saveSettingToR2 } from "./storage/r2-config";

export const getJsonSetting = async <T = any>(
    c: Context<HonoCustomType>, key: string
): Promise<T | null> => {
    const value = await getSetting(c, key);
    if (!value) {
        return null;
    }
    try {
        return JSON.parse(value) as T;
    } catch (e) {
        // Fail closed: corrupt system/pricing config must not silently
        // become defaults (Telegram off / models free).
        console.error(`GetJsonSetting: corrupt JSON for ${key}`);
        throw new Error(`Corrupt configuration for ${key}`);
    }
}

export const getSetting = async (
    c: Context<HonoCustomType>, key: string
): Promise<string | null> => {
    // Settings live in R2 (config/settings/<key>.json). Read errors
    // propagate (fail closed) instead of looking like "not configured".
    return await getSettingFromR2(c, key);
}

export const saveSetting = async (
    c: Context<HonoCustomType>,
    key: string, value: string
) => {
    await saveSettingToR2(c, key, value);
    return true;
}

/**
 * 通配符匹配函数
 * 支持 * 匹配任意字符
 * 例如: "claude-*" 匹配 "claude-opus-4", "*claude*" 匹配 "my-claude-model"
 */
export const wildcardMatch = (pattern: string, str: string): boolean => {
    // 精确匹配优先
    if (pattern === str) return true;
    // 没有通配符则不匹配
    if (!pattern.includes('*')) return false;

    // 将通配符模式转换为正则表达式
    const regexPattern = pattern
        .split('*')
        .map(s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
        .join('.*');
    const regex = new RegExp(`^${regexPattern}$`, 'i');
    return regex.test(str);
}

/**
 * 从 deployment_mapper 中查找匹配的部署名称
 * 支持精确匹配和通配符匹配
 * 返回 { pattern, deployment } 或 null
 */
export const findDeploymentMapping = (
    deploymentMapper: Record<string, string> | undefined,
    model: string
): { pattern: string; deployment: string } | null => {
    if (!deploymentMapper) return null;

    // 1. 精确匹配优先（大小写不敏感）
    const normalizedModel = model.toLowerCase();
    for (const [pattern, deployment] of Object.entries(deploymentMapper)) {
        if (pattern.toLowerCase() === normalizedModel) {
            return { pattern, deployment };
        }
    }

    // 2. 通配符匹配
    for (const pattern of Object.keys(deploymentMapper)) {
        if (pattern.includes('*') && wildcardMatch(pattern, model)) {
            return { pattern, deployment: deploymentMapper[pattern] };
        }
    }

    return null;
}

export const getChannelModels = (
    config: Partial<Pick<ChannelConfig, "models" | "supported_models" | "deployment_mapper">>
): ChannelModelMapping[] => {
    return normalizeChannelConfig(config as Partial<ChannelConfig>).models
        .filter((channelModel) => channelModel.enabled !== false);
}

export const findChannelModelMapping = (
    config: Partial<Pick<ChannelConfig, "models" | "supported_models" | "deployment_mapper">>,
    model: string
): ChannelModelMapping | null => {
    const channelModels = getChannelModels(config);

    // 精确匹配（大小写不敏感）
    const normalizedModel = model.toLowerCase();
    for (const channelModel of channelModels) {
        if (channelModel.name.toLowerCase() === normalizedModel) {
            return channelModel;
        }
    }

    for (const channelModel of channelModels) {
        if (channelModel.name.includes('*') && wildcardMatch(channelModel.name, model)) {
            return channelModel;
        }
    }

    return null;
}

export const findSupportedModel = (
    supportedModels: string[] | undefined,
    model: string
): string | null => {
    if (!supportedModels || supportedModels.length === 0) return null;

    // 精确匹配（大小写不敏感）
    const normalizedModel = model.toLowerCase();
    for (const supportedModel of supportedModels) {
        if (supportedModel.toLowerCase() === normalizedModel) {
            return supportedModel;
        }
    }

    for (const pattern of supportedModels) {
        if (pattern.includes('*') && wildcardMatch(pattern, model)) {
            return pattern;
        }
    }

    return null;
}

export const getSupportedModels = (
    config: Pick<ChannelConfig, "models" | "supported_models" | "deployment_mapper">
): string[] => {
    return getChannelModels(config).map((channelModel) => channelModel.name);
}
