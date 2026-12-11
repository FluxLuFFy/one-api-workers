// Translation layer so `openai-responses` / `azure-openai-responses`
// channels can serve POST /v1/chat/completions: the chat request is
// converted to a Responses API request for the upstream
// (POST {endpoint}/v1/responses) and the upstream response is converted
// back to chat-completion shape. Requests that arrive on /v1/responses
// are proxied untouched by the callers.

export const isChatCompletionsPath = (pathname: string): boolean =>
    pathname.endsWith("/chat/completions")

const convertContentPart = (part: any, role: string): any | null => {
    if (!part || typeof part !== "object") return null
    if (part.type === "text" || part.type === "input_text" || part.type === "output_text") {
        return {
            type: role === "assistant" ? "output_text" : "input_text",
            text: typeof part.text === "string" ? part.text : "",
        }
    }
    if (part.type === "image_url") {
        const url = typeof part.image_url === "string" ? part.image_url : part.image_url?.url
        if (!url) return null
        return { type: "input_image", image_url: url }
    }
    if (part.type === "input_image") return part
    return null
}

const convertMessageContent = (content: any, role: string): any => {
    if (typeof content === "string") return content
    if (Array.isArray(content)) {
        const parts = content
            .map((part) => convertContentPart(part, role))
            .filter(Boolean)
        return parts.length > 0 ? parts : ""
    }
    return ""
}

const convertMessagesToInput = (messages: any[]): any[] => {
    const input: any[] = []
    for (const message of messages) {
        if (!message || typeof message !== "object") continue
        const role = message.role || "user"
        if (role === "tool" || role === "function") {
            input.push({
                type: "function_call_output",
                call_id: message.tool_call_id || message.name || "",
                output: typeof message.content === "string"
                    ? message.content
                    : JSON.stringify(message.content ?? ""),
            })
            continue
        }
        const content = convertMessageContent(message.content, role)
        if (content !== "" || !(Array.isArray(message.tool_calls) && message.tool_calls.length > 0)) {
            input.push({ role, content })
        }
        if (Array.isArray(message.tool_calls)) {
            for (const toolCall of message.tool_calls) {
                input.push({
                    type: "function_call",
                    call_id: toolCall.id || "",
                    name: toolCall.function?.name || "",
                    arguments: toolCall.function?.arguments || "{}",
                })
            }
        }
    }
    return input
}

const convertTools = (tools: any): any[] | undefined => {
    if (!Array.isArray(tools) || tools.length === 0) return undefined
    const converted = tools
        .map((tool) => {
            if (tool?.type === "function" && tool.function) {
                return {
                    type: "function",
                    name: tool.function.name,
                    description: tool.function.description,
                    parameters: tool.function.parameters,
                    strict: tool.function.strict,
                }
            }
            return tool
        })
        .filter(Boolean)
    return converted.length > 0 ? converted : undefined
}

const convertToolChoice = (toolChoice: any): any => {
    if (toolChoice && typeof toolChoice === "object" && toolChoice.type === "function") {
        return { type: "function", name: toolChoice.function?.name || toolChoice.name }
    }
    return toolChoice
}

export const convertChatRequestToResponses = (body: any): any => {
    const {
        messages,
        max_tokens,
        max_completion_tokens,
        stream_options,
        response_format,
        reasoning_effort,
        functions,
        function_call,
        n,
        logprobs,
        top_logprobs,
        presence_penalty,
        frequency_penalty,
        logit_bias,
        seed,
        ...rest
    } = body || {}

    const converted: any = {
        ...rest,
        input: convertMessagesToInput(Array.isArray(messages) ? messages : []),
    }

    const maxOutputTokens = max_completion_tokens ?? max_tokens
    if (maxOutputTokens != null) converted.max_output_tokens = maxOutputTokens
    if (converted.tools) converted.tools = convertTools(converted.tools)
    if (converted.tool_choice) converted.tool_choice = convertToolChoice(converted.tool_choice)
    if (reasoning_effort) converted.reasoning = { ...(converted.reasoning || {}), effort: reasoning_effort }
    if (response_format?.type === "json_schema" && response_format.json_schema) {
        converted.text = {
            ...(converted.text || {}),
            format: { type: "json_schema", ...response_format.json_schema },
        }
    } else if (response_format?.type === "json_object") {
        converted.text = { ...(converted.text || {}), format: { type: "json_object" } }
    }
    return converted
}

const extractOutputText = (response: any): string => {
    if (typeof response?.output_text === "string" && response.output_text) {
        return response.output_text
    }
    let text = ""
    for (const item of response?.output || []) {
        if (item?.type === "message") {
            for (const part of item.content || []) {
                if (part?.type === "output_text" && typeof part.text === "string") {
                    text += part.text
                }
            }
        }
    }
    return text
}

const extractToolCalls = (response: any): any[] => {
    const toolCalls: any[] = []
    for (const item of response?.output || []) {
        if (item?.type === "function_call") {
            toolCalls.push({
                id: item.call_id || item.id || "",
                type: "function",
                function: { name: item.name || "", arguments: item.arguments || "{}" },
            })
        }
    }
    return toolCalls
}

const finishReasonFor = (response: any, toolCalls: any[]): string => {
    if (response?.status === "incomplete") {
        return response.incomplete_details?.reason === "max_output_tokens" ? "length" : "stop"
    }
    return toolCalls.length > 0 ? "tool_calls" : "stop"
}

export const convertResponsesToChat = (response: any, requestedModel: string): any => {
    const toolCalls = extractToolCalls(response)
    const usage = response?.usage || {}
    const promptTokens = usage.input_tokens ?? usage.prompt_tokens ?? 0
    const completionTokens = usage.output_tokens ?? usage.completion_tokens ?? 0
    const message: any = {
        role: "assistant",
        content: extractOutputText(response) || null,
    }
    if (toolCalls.length > 0) message.tool_calls = toolCalls

    return {
        id: response?.id ? `chatcmpl-${String(response.id).replace(/^resp_/, "")}` : "chatcmpl-unknown",
        object: "chat.completion",
        created: response?.created_at ?? Math.floor(Date.now() / 1000),
        model: requestedModel || response?.model || "",
        choices: [{
            index: 0,
            message,
            finish_reason: finishReasonFor(response, toolCalls),
        }],
        usage: {
            prompt_tokens: promptTokens,
            completion_tokens: completionTokens,
            total_tokens: usage.total_tokens ?? promptTokens + completionTokens,
            ...(usage.input_tokens_details
                ? { prompt_tokens_details: usage.input_tokens_details }
                : {}),
        },
    }
}

// Transform an upstream Responses SSE stream into chat-completion chunks.
export const transformResponsesStreamToChat = (
    upstream: ReadableStream<Uint8Array>,
    requestedModel: string,
    includeUsage: boolean,
): ReadableStream<Uint8Array> => {
    const encoder = new TextEncoder()
    const decoder = new TextDecoder()
    let buffer = ""
    let responseId = "chatcmpl-unknown"
    let created = Math.floor(Date.now() / 1000)
    let sentRole = false
    let toolCallIndex = -1
    const toolCallIndexes = new Map<string, number>()

    const chunk = (delta: any, finishReason: string | null = null, usage?: any): string => {
        const payload: any = {
            id: responseId,
            object: "chat.completion.chunk",
            created,
            model: requestedModel,
            choices: [{ index: 0, delta, finish_reason: finishReason }],
        }
        if (usage) payload.usage = usage
        return `data: ${JSON.stringify(payload)}\n\n`
    }

    const handleEvent = (event: any, enqueue: (text: string) => void) => {
        if (event?.response?.id) {
            responseId = `chatcmpl-${String(event.response.id).replace(/^resp_/, "")}`
        }
        if (event?.response?.created_at) created = event.response.created_at

        switch (event?.type) {
            case "response.created":
            case "response.in_progress":
                if (!sentRole) {
                    sentRole = true
                    enqueue(chunk({ role: "assistant", content: "" }))
                }
                break
            case "response.output_text.delta":
                if (!sentRole) {
                    sentRole = true
                    enqueue(chunk({ role: "assistant", content: "" }))
                }
                if (typeof event.delta === "string" && event.delta) {
                    enqueue(chunk({ content: event.delta }))
                }
                break
            case "response.output_item.added":
                if (event.item?.type === "function_call") {
                    toolCallIndex += 1
                    toolCallIndexes.set(event.item.id || String(toolCallIndex), toolCallIndex)
                    enqueue(chunk({
                        tool_calls: [{
                            index: toolCallIndex,
                            id: event.item.call_id || event.item.id || "",
                            type: "function",
                            function: { name: event.item.name || "", arguments: "" },
                        }],
                    }))
                }
                break
            case "response.function_call_arguments.delta": {
                const index = toolCallIndexes.get(event.item_id) ?? Math.max(toolCallIndex, 0)
                if (typeof event.delta === "string" && event.delta) {
                    enqueue(chunk({
                        tool_calls: [{ index, function: { arguments: event.delta } }],
                    }))
                }
                break
            }
            case "response.completed":
            case "response.incomplete":
            case "response.failed": {
                const toolCalls = extractToolCalls(event.response)
                const usage = event.response?.usage
                const chatUsage = includeUsage && usage ? {
                    prompt_tokens: usage.input_tokens ?? 0,
                    completion_tokens: usage.output_tokens ?? 0,
                    total_tokens: usage.total_tokens
                        ?? (usage.input_tokens ?? 0) + (usage.output_tokens ?? 0),
                } : undefined
                enqueue(chunk({}, finishReasonFor(event.response, toolCalls), chatUsage))
                enqueue("data: [DONE]\n\n")
                break
            }
        }
    }

    return upstream.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
        transform(bytes, controller) {
            buffer += decoder.decode(bytes, { stream: true })
            const lines = buffer.split("\n")
            buffer = lines.pop() || ""
            for (const line of lines) {
                const trimmed = line.trim()
                if (!trimmed.startsWith("data:")) continue
                const data = trimmed.slice(5).trim()
                if (!data || data === "[DONE]") continue
                try {
                    handleEvent(JSON.parse(data), (text) => controller.enqueue(encoder.encode(text)))
                } catch {
                    // Ignore malformed upstream events.
                }
            }
        },
        flush(controller) {
            const trimmed = buffer.trim()
            if (trimmed.startsWith("data:")) {
                const data = trimmed.slice(5).trim()
                if (data && data !== "[DONE]") {
                    try {
                        handleEvent(JSON.parse(data), (text) => controller.enqueue(encoder.encode(text)))
                    } catch {
                        // Ignore malformed upstream events.
                    }
                }
            }
        },
    }))
}
