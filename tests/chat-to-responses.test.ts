import { expect, test } from "bun:test";
import {
    convertChatRequestToResponses,
    convertResponsesToChat,
    transformResponsesStreamToChat,
} from "../src/providers/shared/chat-to-responses";
import { getRoutePolicy } from "../src/providers/shared/route-policy";

test("chat-completions route allows responses channel types", () => {
    const allowed = getRoutePolicy("chat-completions").allowedTypes || [];
    expect(allowed).toContain("openai-responses");
    expect(allowed).toContain("azure-openai-responses");
    expect(allowed).toContain("openai");
});

test("chat request converts to responses request", () => {
    const converted = convertChatRequestToResponses({
        model: "upstream-model",
        messages: [
            { role: "system", content: "Be brief." },
            { role: "user", content: "Hi" },
            {
                role: "assistant",
                content: null,
                tool_calls: [{
                    id: "call_1",
                    type: "function",
                    function: { name: "lookup", arguments: "{\"q\":\"x\"}" },
                }],
            },
            { role: "tool", tool_call_id: "call_1", content: "result" },
        ],
        max_tokens: 128,
        temperature: 0.5,
        tools: [{
            type: "function",
            function: { name: "lookup", description: "Look up", parameters: { type: "object" } },
        }],
        stream_options: { include_usage: true },
    });

    expect(converted.model).toBe("upstream-model");
    expect(converted.max_output_tokens).toBe(128);
    expect(converted.max_tokens).toBeUndefined();
    expect(converted.stream_options).toBeUndefined();
    expect(converted.input[0]).toEqual({ role: "system", content: "Be brief." });
    expect(converted.input[1]).toEqual({ role: "user", content: "Hi" });
    expect(converted.input[2]).toEqual({
        type: "function_call",
        call_id: "call_1",
        name: "lookup",
        arguments: "{\"q\":\"x\"}",
    });
    expect(converted.input[3]).toEqual({
        type: "function_call_output",
        call_id: "call_1",
        output: "result",
    });
    expect(converted.tools[0]).toEqual({
        type: "function",
        name: "lookup",
        description: "Look up",
        parameters: { type: "object" },
        strict: undefined,
    });
});

test("responses reply converts to chat completion", () => {
    const chat = convertResponsesToChat({
        id: "resp_123",
        created_at: 1700000000,
        model: "upstream-model",
        status: "completed",
        output: [{
            type: "message",
            content: [{ type: "output_text", text: "Hello!" }],
        }],
        usage: { input_tokens: 10, output_tokens: 3, total_tokens: 13 },
    }, "Deep");

    expect(chat.object).toBe("chat.completion");
    expect(chat.model).toBe("Deep");
    expect(chat.choices[0].message).toEqual({ role: "assistant", content: "Hello!" });
    expect(chat.choices[0].finish_reason).toBe("stop");
    expect(chat.usage).toEqual({ prompt_tokens: 10, completion_tokens: 3, total_tokens: 13 });
});

test("responses SSE stream converts to chat chunks", async () => {
    const events = [
        { type: "response.created", response: { id: "resp_9", created_at: 1700000000 } },
        { type: "response.output_text.delta", delta: "Hel" },
        { type: "response.output_text.delta", delta: "lo" },
        {
            type: "response.completed",
            response: {
                id: "resp_9",
                status: "completed",
                output: [],
                usage: { input_tokens: 5, output_tokens: 2, total_tokens: 7 },
            },
        },
    ];
    const upstream = new ReadableStream<Uint8Array>({
        start(controller) {
            const encoder = new TextEncoder();
            for (const event of events) {
                controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
            }
            controller.close();
        },
    });

    const text = await new Response(
        transformResponsesStreamToChat(upstream, "Deep", true)
    ).text();
    const chunks = text
        .split("\n")
        .filter((line) => line.startsWith("data:") && !line.includes("[DONE]"))
        .map((line) => JSON.parse(line.slice(5)));

    expect(chunks[0].choices[0].delta.role).toBe("assistant");
    expect(chunks.map((c) => c.choices[0].delta.content || "").join("")).toBe("Hello");
    const last = chunks[chunks.length - 1];
    expect(last.choices[0].finish_reason).toBe("stop");
    expect(last.usage).toEqual({ prompt_tokens: 5, completion_tokens: 2, total_tokens: 7 });
    expect(text).toContain("data: [DONE]");
});
