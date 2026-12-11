import { Context } from "hono"
import {
    getChannelRows,
    getTokenRow,
    getTokenUsage,
    listChannelRows,
} from "../../storage/r2-config";

export const getApiKeyFromHeaders = (c: Context<HonoCustomType>): string | null => {
    const authHeader = c.req.raw.headers.get('Authorization');
    const xApiKey = c.req.raw.headers.get('x-api-key');

    if (authHeader) {
        return /^Bearer\s+/i.test(authHeader) ? authHeader.replace(/^Bearer\s+/i, "").trim() : authHeader.trim();
    }
    if (xApiKey) {
        return xApiKey.trim();
    }
    return null;
}

export const fetchTokenData = async (c: Context<HonoCustomType>, apiKey: string) => {
    // Token config lives in R2; the usage counter lives in D1.
    const tokenRow = await getTokenRow(c, apiKey);

    if (!tokenRow || !tokenRow.value) {
        return null;
    }

    let tokenData: ApiTokenData;
    try {
        tokenData = JSON.parse(tokenRow.value) as ApiTokenData;
    } catch (error) {
        console.error('Invalid token config, treating as invalid:', error);
        return null;
    }

    return {
        tokenData,
        usage: await getTokenUsage(c, apiKey),
    };
}

export const fetchChannelsForToken = async (
    c: Context<HonoCustomType>,
    tokenData: ApiTokenData
) => {
    const channelKeys = tokenData.channel_keys;

    if (!channelKeys || channelKeys.length === 0) {
        return { results: await listChannelRows(c) };
    }

    return { results: await getChannelRows(c, channelKeys) };
}

export const fetchAllChannels = async (c: Context<HonoCustomType>) => {
    return { results: await listChannelRows(c) };
}
