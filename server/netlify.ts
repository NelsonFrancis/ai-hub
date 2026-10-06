/* Netlify adapter: real storage (Netlify Blobs), environment variables and fetch. */
import { getStore } from "@netlify/blobs";
import type { Deps, Env, Store } from "./core";

export function netlifyDeps(): Deps {
  const blobs = getStore({ name: "ai-hub-billing", consistency: "strong" });
  const store: Store = {
    get: async <T>(key: string) => (await blobs.get(key, { type: "json" })) as T | null,
    set: async (key, value, opts) => { const r = await blobs.setJSON(key, value, opts?.onlyIfNew ? { onlyIfNew: true } : undefined); return r?.modified !== false; },
  };
  return { store, env: process.env as unknown as Env, fetch };
}
export const clientIp = (req: Request, ctx?: { ip?: string }) => ctx?.ip || req.headers.get("x-nf-client-connection-ip") || "";
export const readJson = async (req: Request) => { try { return await req.json(); } catch { return {}; } };
