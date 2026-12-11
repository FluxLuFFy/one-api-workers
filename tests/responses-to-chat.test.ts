import { describe, expect, test } from "bun:test";
import { convertResponsesRequestToChat, convertChatToResponses } from "../src/providers/shared/responses-to-chat";

describe("responses via chat channel", () => {
    test("request conversion with instructions + input items", () => {
        const chat = convertResponsesRequestToChat({
            model: "Deep", instructions: "Be brief", max_output_tokens: 64,
            input: [{ role: "user", content: [{ type: "input_text", text: "hi" }] }],
        });
        expect(chat.messages).toEqual([
            { role: "system", content: "Be brief" },
            { role: "user", content: "hi" },
        ]);
        expect(chat.max_tokens).toBe(64);
    });
    test("string input", () => {
        expect(convertResponsesRequestToChat({ model: "m", input: "hello" }).messages)
            .toEqual([{ role: "user", content: "hello" }]);
    });
    test("reply conversion with usage + cached", () => {
        const r = convertChatToResponses({
            id: "abc", created: 1, model: "up",
            choices: [{ message: { content: "ok" }, finish_reason: "stop" }],
            usage: { prompt_tokens: 100, completion_tokens: 5, total_tokens: 105, prompt_tokens_details: { cached_tokens: 40 } },
        }, "Deep");
        expect(r.object).toBe("response");
        expect(r.output_text).toBe("ok");
        expect(r.usage.input_tokens_details.cached_tokens).toBe(40);
    });
});
