import { handleConfig, type Env } from "../../server/core";
export default async () => Response.json(handleConfig(process.env as unknown as Partial<Env>), { headers: { "Cache-Control": "no-store" } });
export const config = { path: "/api/config" };
