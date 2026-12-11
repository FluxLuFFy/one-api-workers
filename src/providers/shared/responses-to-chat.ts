// Reverse translation: openai-type (chat) channels serving POST /v1/responses
// (Codex-style clients). Responses request -> chat request upstream,
// chat reply -> Responses shape back.
export const isResponsesPath = (pathname: string): boolean => pathname.endsWith("/responses");

const contentToChat = (content: any): any => {
    if (typeof content === "string") return content;
    if (!Array.isArray(content)) return "";
    const parts = content.map((part: any) => {
        if (!part || typeof part !== "object") return null;
        if (["input_text", "output_text", "text"].includes(part.type)) return { type: "text", text: part.text || "" };
        if (part.type === "input_image") return { type: "image_url", image_url: { url: part.image_url } };
        return null;
    }).filter(Boolean);
    return parts.length === 1 && parts[0]?.type === "text" ? parts[0].text : parts;
};

export const convertResponsesRequestToChat = (body: any): any => {
    const { input, instructions, max_output_tokens, text, reasoning, ...rest } = body || {};
    const messages: any[] = [];
    if (instructions) messages.push({ role: "system", content: instructions });
    if (typeof input === "string") {
        messages.push({ role: "user", content: input });
    } else if (Array.isArray(input)) {
        for (const item of input) {
            if (!item || typeof item !== "object") continue;
            if (item.type === "function_call_output") {
                messages.push({ role: "tool", tool_call_id: item.call_id || "", content: typeof item.output === "string" ? item.output : JSON.stringify(item.output ?? "") });
            } else if (item.type === "function_call") {
                messages.push({ role: "assistant", content: null, tool_calls: [{ id: item.call_id || "", type: "function", function: { name: item.name || "", arguments: item.arguments || "{}" } }] });
            } else if (item.role) {
                messages.push({ role: item.role, content: contentToChat(item.content) });
            }
        }
    }
    const tools = Array.isArray(body?.tools) ? body.tools.map((tool: any) =>
        tool?.type === "function" && !tool.function
            ? { type: "function", function: { name: tool.name, description: tool.description, parameters: tool.parameters, strict: tool.strict } }
            : tool) : undefined;
    const toolChoice = body?.tool_choice && typeof body.tool_choice === "object" && body.tool_choice.type === "function"
        ? { type: "function", function: { name: body.tool_choice.name } } : body?.tool_choice;
    return {
        ...rest,
        messages,
        ...(max_output_tokens ? { max_tokens: max_output_tokens } : {}),
        ...(tools ? { tools } : {}),
        ...(toolChoice !== undefined ? { tool_choice: toolChoice } : {}),
        ...(text?.format ? { response_format: text.format } : {}),
        ...(reasoning?.effort ? { reasoning_effort: reasoning.effort } : {}),
    };
};

export const convertChatToResponses = (chat: any, model: string): any => {
    const choice = chat?.choices?.[0] || {};
    const message = choice.message || {};
    const output: any[] = [];
    if (message.reasoning_content) {
        output.push({ type: "reasoning", id: `rs_${chat.id || ""}`, summary: [{ type: "summary_text", text: String(message.reasoning_content) }] });
    }
    if (Array.isArray(message.tool_calls)) {
        for (const tc of message.tool_calls) {
            output.push({ type: "function_call", id: tc.id || "", call_id: tc.id || "", name: tc.function?.name || "", arguments: tc.function?.arguments || "{}", status: "completed" });
        }
    }
    output.push({
        type: "message", id: `msg_${chat.id || ""}`, role: "assistant", status: "completed",
        content: [{ type: "output_text", text: typeof message.content === "string" ? message.content : "", annotations: [] }],
    });
    const usage = chat?.usage || {};
    return {
        id: `resp_${chat.id || crypto.randomUUID()}`,
        object: "response",
        created_at: chat.created || Math.floor(Date.now() / 1000),
        status: choice.finish_reason === "length" ? "incomplete" : "completed",
        model: model || chat.model || "",
        output,
        output_text: typeof message.content === "string" ? message.content : "",
        usage: {
            input_tokens: usage.prompt_tokens ?? 0,
            output_tokens: usage.completion_tokens ?? 0,
            total_tokens: usage.total_tokens ?? ((usage.prompt_tokens || 0) + (usage.completion_tokens || 0)),
            input_tokens_details: { cached_tokens: usage.prompt_tokens_details?.cached_tokens ?? usage.cached_tokens ?? 0 },
        },
    };
};

/** Transform chat SSE chunks into Responses SSE events. */
export const transformChatStreamToResponses = (
    stream: ReadableStream<Uint8Array>, model: string
): ReadableStream<Uint8Array> => {
    const decoder = new TextDecoder();
    const encoder = new TextEncoder();
    let buffer = "";
    let seq = 0;
    let fullText = "";
    let usage: any = null;
    const responseId = `resp_${crypto.randomUUID()}`;
    const itemId = `msg_${crypto.randomUUID()}`;
    const emit = (controller: TransformStreamDefaultController, type: string, data: any) => {
        controller.enqueue(encoder.encode(`event: ${type}\ndata: ${JSON.stringify({ type, sequence_number: seq++, ...data })}\n\n`));
    };
    return stream.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
        start(controller) {
            emit(controller, "response.created", { response: { id: responseId, object: "response", status: "in_progress", model, output: [] } });
            emit(controller, "response.output_item.added", { output_index: 0, item: { type: "message", id: itemId, role: "assistant", status: "in_progress", content: [] } });
            emit(controller, "response.content_part.added", { item_id: itemId, output_index: 0, content_index: 0, part: { type: "output_text", text: "", annotations: [] } });
        },
        transform(chunk, controller) {
            buffer += decoder.decode(chunk, { stream: true });
            const lines = buffer.split("\n");
            buffer = lines.pop() || "";
            for (const line of lines) {
                const trimmed = line.trim();
                if (!trimmed.startsWith("data:")) continue;
                const payload = trimmed.slice(5).trim();
                if (!payload || payload === "[DONE]") continue;
                try {
                    const parsed = JSON.parse(payload);
                    if (parsed.usage) usage = parsed.usage;
                    const delta = parsed.choices?.[0]?.delta?.content;
                    if (typeof delta === "string" && delta) {
                        fullText += delta;
                        emit(controller, "response.output_text.delta", { item_id: itemId, output_index: 0, content_index: 0, delta });
                    }
                } catch { /* ignore partial */ }
            }
        },
        flush(controller) {
            emit(controller, "response.output_text.done", { item_id: itemId, output_index: 0, content_index: 0, text: fullText });
            emit(controller, "response.content_part.done", { item_id: itemId, output_index: 0, content_index: 0, part: { type: "output_text", text: fullText, annotations: [] } });
            const item = { type: "message", id: itemId, role: "assistant", status: "completed", content: [{ type: "output_text", text: fullText, annotations: [] }] };
            emit(controller, "response.output_item.done", { output_index: 0, item });
            emit(controller, "response.completed", {
                response: {
                    id: responseId, object: "response", status: "completed", model, output: [item], output_text: fullText,
                    usage: usage ? {
                        input_tokens: usage.prompt_tokens ?? 0, output_tokens: usage.completion_tokens ?? 0,
                        total_tokens: usage.total_tokens ?? 0,
                        input_tokens_details: { cached_tokens: usage.prompt_tokens_details?.cached_tokens ?? 0 },
                    } : { input_tokens: 0, output_tokens: 0, total_tokens: 0 },
                },
            });
        },
    }));
};
