import type { Context } from "@netlify/functions";
import { handleActivate, respond, HttpError } from "../../server/core";
import { netlifyDeps, clientIp, readJson } from "../../server/netlify";
export default async (req: Request, ctx: Context) => respond(async () => { if (req.method !== "POST") throw new HttpError(405, "POST only"); return handleActivate(netlifyDeps(), await readJson(req), clientIp(req, ctx)); });
export const config = { path: "/api/activate" };
