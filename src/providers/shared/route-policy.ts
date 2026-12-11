export type RouteId = "chat-completions" | "messages" | "responses" | "audio-speech" | "embeddings" | "images"

type RoutePolicy = {
    allowedTypes: ChannelType[] | null
}

const CHAT_COMPLETIONS_CHANNEL_TYPES: ChannelType[] = [
    "openai",
    "azure-openai",
    "gemini",
    // Responses channels serve chat completions via translation
    // (see shared/chat-to-responses.ts).
    "openai-responses",
    "azure-openai-responses",
]

const MESSAGES_CHANNEL_TYPES: ChannelType[] = [
    "claude",
    "claude-to-openai",
]

const ROUTE_POLICIES: Record<RouteId, RoutePolicy> = {
    "chat-completions": { allowedTypes: CHAT_COMPLETIONS_CHANNEL_TYPES },
    "messages":         { allowedTypes: MESSAGES_CHANNEL_TYPES },
    // openai-type channels serve /v1/responses via reverse translation
    "responses":        { allowedTypes: ["openai-responses", "azure-openai-responses", "openai", "azure-openai", "gemini"] },
    "audio-speech":     { allowedTypes: ["openai-audio", "azure-openai-audio", "openai", "azure-openai"] },
    "embeddings":       { allowedTypes: ["openai", "azure-openai", "gemini"] },
    "images":           { allowedTypes: ["openai", "azure-openai"] },
}

export const resolveRouteId = (pathname: string): RouteId | null => {
    if (pathname.endsWith("/chat/completions")) return "chat-completions"
    if (pathname.endsWith("/messages")) return "messages"
    if (pathname.endsWith("/responses")) return "responses"
    if (pathname.endsWith("/audio/speech")) return "audio-speech"
    if (pathname.endsWith("/embeddings")) return "embeddings"
    if (pathname.endsWith("/images/generations")) return "images"
    return null
}

export const getRoutePolicy = (routeId: RouteId): RoutePolicy => {
    return ROUTE_POLICIES[routeId]
}
