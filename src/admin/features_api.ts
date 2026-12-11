import { Context } from "hono";
import { OpenAPIRoute } from "chanfana";
import { CommonErrorResponse, CommonSuccessfulResponse } from "../model";
import { getFeatures, saveFeatures } from "../features";

export class FeaturesGetEndpoint extends OpenAPIRoute {
    schema = { tags: ["Admin API"], summary: "Get gateway features config",
        responses: { ...CommonSuccessfulResponse(), ...CommonErrorResponse } };
    async handle(c: Context<HonoCustomType>) {
        return { success: true, data: await getFeatures(c) } as CommonResponse;
    }
}
export class FeaturesUpdateEndpoint extends OpenAPIRoute {
    schema = { tags: ["Admin API"], summary: "Update gateway features config",
        responses: { ...CommonSuccessfulResponse(), ...CommonErrorResponse } };
    async handle(c: Context<HonoCustomType>) {
        const body = await c.req.json().catch(() => null);
        if (!body || typeof body !== "object") return c.text("Invalid JSON body", 400);
        return { success: true, data: await saveFeatures(c, body) } as CommonResponse;
    }
}
