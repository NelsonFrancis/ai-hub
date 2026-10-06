import { handleWebhook, respond, HttpError } from "../../server/core";
import { netlifyDeps } from "../../server/netlify";
// Razorpay signs the RAW body — read it as text before parsing.
export default async (req: Request) => respond(async () => { if (req.method !== "POST") throw new HttpError(405, "POST only"); return handleWebhook(netlifyDeps(), await req.text(), req.headers.get("x-razorpay-signature") || ""); });
export const config = { path: "/api/razorpay-webhook" };
