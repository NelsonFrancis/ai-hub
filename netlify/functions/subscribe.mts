import type { Context } from "@netlify/functions";
import { handleSubscribe, respond, HttpError } from "../../server/core";
import { netlifyDeps, clientIp, readJson } from "../../server/netlify";
export default async (req: Request, ctx: Context) => respond(async () => { if (req.method !== "POST") throw new HttpError(405, "POST only"); return handleSubscribe(netlifyDeps(), await readJson(req), clientIp(req, ctx)); });
export const config = { path: "/api/subscribe" };
