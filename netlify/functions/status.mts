import { handleStatus, respond, HttpError } from "../../server/core";
import { netlifyDeps, readJson } from "../../server/netlify";
export default async (req: Request) => respond(async () => { if (req.method !== "POST") throw new HttpError(405, "POST only"); return handleStatus(netlifyDeps(), await readJson(req)); });
export const config = { path: "/api/status" };
