/* Connect: Perri as an MCP server, so Claude, Claude Code, ChatGPT or any MCP app can make videos, pictures and speech
   with the customer's plan. Each link carries a private token (prr_…); only its SHA-256 is stored ("mcp:<hash>"), and
   "mcplinks:<userId>" lists a customer's hashes so "Disconnect everywhere" can remove them. The endpoint speaks MCP over
   Streamable HTTP with plain JSON replies (initialize, tools/list, tools/call, ping); no session is needed. Every tool uses
   the same checks as the app: an active plan, its key's monthly cap, and the per-user rate limits. */
import { createHash, randomBytes } from "node:crypto";
import { HttpError, activeSubOf, decrypt, orGetKey, rateLimit, type Deps } from "./core";
import { handleCreateVideo, handleVideoStatus, videoContent, videoModels, VIDEO_MODEL } from "./videos";
import { USD_PER_CREDIT } from "./pricing";

const OR_API = "https://openrouter.ai/api/v1";
export const MCP_PROTOCOL = "2025-06-18";
export const MAX_LINKS = 5, CALLS_PER_HOUR = 120, TTS_MAX_CHARS = 5000;
const TOKEN = /^prr_[A-Za-z0-9_-]{30,60}$/;
const K = { token: (hash: string) => "mcp:" + hash, links: (userId: string) => "mcplinks:" + userId };
const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const now = (d: Deps) => (d.now ? d.now() : Date.now());

/* ---------- links ---------- */
/** A new connection link for a customer with an active plan. The token is returned once and never stored. */
export async function makeLink(d: Deps, userId: string) {
  const sub = await activeSubOf(d, userId);
  if (!sub?.keyHash) throw new HttpError(409, "Connect needs an active plan — choose a plan first.");
  await rateLimit(d, userId, "mcp-link", 20);
  const token = "prr_" + randomBytes(30).toString("base64url"), hash = sha(token);
  await d.store.set(K.token(hash), { userId, createdAt: now(d) });
  const links = [...((await d.store.get<string[]>(K.links(userId))) || []), hash];
  for (const old of links.splice(0, Math.max(0, links.length - MAX_LINKS))) await d.store.del(K.token(old)); // keep the newest few
  await d.store.set(K.links(userId), links);
  return { token, links: links.length };
}
/** Disconnect everywhere: every link this customer made stops working. */
export async function revokeLinks(d: Deps, userId: string) {
  const links = (await d.store.get<string[]>(K.links(userId))) || [];
  for (const h of links) await d.store.del(K.token(h));
  await d.store.del(K.links(userId));
  return { ok: true, removed: links.length };
}
export async function linkCount(d: Deps, userId: string) { return { links: ((await d.store.get<string[]>(K.links(userId))) || []).length }; }
export async function userOfToken(d: Deps, token: string): Promise<string | null> {
  if (!TOKEN.test(token)) return null;
  return (await d.store.get<{ userId: string }>(K.token(sha(token))))?.userId || null;
}

/* ---------- tools ---------- */
const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
export const TOOLS = [
  { name: "generate_video", title: "Make a video",
    description: "Start rendering a short video from a text description, with the user's Perri plan. Returns a job id: call video_status until it is ready (usually 1–5 minutes).",
    inputSchema: { type: "object", properties: {
      prompt: { type: "string", description: "What happens in the video, in plain words (at least 10 characters)." },
      seconds: { type: "integer", description: "Length in seconds (default 5; the model's nearest length is used)." },
      resolution: { type: "string", enum: ["480p", "720p", "1080p"], description: "Default 720p." },
      aspect_ratio: { type: "string", enum: ["16:9", "9:16", "1:1"], description: "Default 16:9." },
      model: { type: "string", description: "Optional OpenRouter video model id; default Wan 3.0 (good value)." } }, required: ["prompt"] } },
  { name: "video_status", title: "Check a video",
    description: "Progress of a video from generate_video. When ready, gives a private download link for the MP4.",
    inputSchema: { type: "object", properties: { job_id: { type: "string" } }, required: ["job_id"] } },
  { name: "generate_image", title: "Make a picture",
    description: "Create one picture from a description with the user's Perri plan.",
    inputSchema: { type: "object", properties: { prompt: { type: "string" }, aspect_ratio: { type: "string", enum: ["1:1", "16:9", "9:16", "4:3", "3:4"], description: "Default 1:1." } }, required: ["prompt"] } },
  { name: "text_to_speech", title: "Read text aloud",
    description: `Turn text (up to ${TTS_MAX_CHARS} characters) into an MP3 voice-over with the user's Perri plan.`,
    inputSchema: { type: "object", properties: { text: { type: "string" },
      voice: { type: "string", description: "Voice name for the model (default af_heart, a warm US English voice)." },
      model: { type: "string", description: "Optional OpenRouter speech model id; default hexgrad/kokoro-82m (lowest cost)." } }, required: ["text"] } },
  { name: "credits_left", title: "Credits left", description: "How many Perri credits are left this month.", inputSchema: { type: "object", properties: {} } },
] as const;

async function planKey(d: Deps, userId: string) {
  const sub = await activeSubOf(d, userId);
  if (!sub?.keyHash || !sub.keyEnc) throw new HttpError(409, "This needs an active Perri plan — choose one at perri.in.");
  return { sub, key: decrypt(d.env.KEY_ENCRYPTION_SECRET, sub.keyEnc) };
}
async function creditsLeft(d: Deps, userId: string) {
  const { sub } = await planKey(d, userId); const k = await orGetKey(d, sub.keyHash!);
  return Math.floor(Math.max(0, (k.limit ?? 0) - k.usage) / USD_PER_CREDIT);
}
async function orPost(d: Deps, path: string, key: string, body: unknown) {
  const r = await d.fetch(OR_API + path, { method: "POST", headers: { Authorization: "Bearer " + key, "Content-Type": "application/json", "X-Title": "Perri" }, body: JSON.stringify(body) });
  if (!r.ok) {
    const j = await r.json().catch(() => ({})) as { error?: { message?: string } | string };
    const msg = typeof j.error === "string" ? j.error : j.error?.message;
    throw new HttpError(r.status === 402 ? 402 : 502, r.status === 402 ? "Not enough credits left this month — top up at perri.in." : msg || `The provider returned an error (${r.status}).`);
  }
  return r;
}
let imageModel: { id: string; at: number } | null = null;
async function pickImageModel(d: Deps) {
  if (imageModel && now(d) - imageModel.at < 6 * 3600_000) return imageModel.id;
  let id = "google/gemini-2.5-flash-image";
  try {
    const r = await d.fetch(OR_API + "/models?output_modalities=image");
    const list = ((await r.json()) as { data?: { id: string; created?: number }[] }).data || [];
    const g = list.filter(m => m.id.startsWith("google/") && !m.id.includes(":")).sort((a, b) => (b.created || 0) - (a.created || 0))[0];
    if (g) id = g.id;
  } catch { /* keep the default */ }
  imageModel = { id, at: now(d) };
  return id;
}

type Content = { type: "text"; text: string } | { type: "image" | "audio"; data: string; mimeType: string };
const text = (t: string, extra?: unknown): { content: Content[]; structuredContent?: unknown } => ({ content: [{ type: "text", text: t }], ...(extra ? { structuredContent: extra } : {}) });

export async function callTool(d: Deps, userId: string, name: string, args: Record<string, unknown>, links: { video: (id: string) => string }) {
  await rateLimit(d, userId, "mcp", CALLS_PER_HOUR);
  switch (name) {
    case "credits_left": { const n = await creditsLeft(d, userId); return text(`${n.toLocaleString("en-IN")} credits left this month.`, { credits: n }); }
    case "generate_video": {
      const prompt = str(args.prompt), want = Number(args.seconds) || 5;
      const id = str(args.model) || VIDEO_MODEL, m = (await videoModels(d)).find(x => x.id === id);
      if (!m) throw new HttpError(400, "Unknown video model. Leave model empty to use the default.");
      const duration = [...m.durations].sort((a, b) => Math.abs(a - want) - Math.abs(b - want))[0];
      const resolution = m.resolutions.includes(str(args.resolution)) ? str(args.resolution) : m.resolutions.includes("720p") ? "720p" : m.resolutions[0];
      const aspectRatio = m.aspects.includes(str(args.aspect_ratio)) ? str(args.aspect_ratio) : m.aspects.includes("16:9") ? "16:9" : m.aspects[0];
      const r = await handleCreateVideo(d, userId, { model: m.id, prompt, duration, resolution, aspectRatio });
      return text(`Rendering started: ${duration}s at ${resolution}, ${aspectRatio}, about ${r.estimateCredits.toLocaleString("en-IN")} credits. Job id: ${r.jobId}. Check it with video_status in a minute or two.`, { job_id: r.jobId, status: r.status, seconds: duration, resolution, aspect_ratio: aspectRatio, credits: r.estimateCredits });
    }
    case "video_status": {
      const id = str(args.job_id); const r = await handleVideoStatus(d, userId, id);
      if (r.ready) { const url = links.video(id); return text(`The video is ready. Download it here (private link): ${url}`, { status: r.status, ready: true, download_url: url }); }
      if (r.status === "failed") return text(`The video failed: ${r.error || "unknown reason"}.`, { status: r.status, ready: false, error: r.error });
      return text(`Still rendering (${r.status}). Check again in a minute.`, { status: r.status, ready: false });
    }
    case "generate_image": {
      const prompt = str(args.prompt); if (prompt.length < 3) throw new HttpError(400, "Describe the picture first.");
      const { key } = await planKey(d, userId);
      const aspect = ["1:1", "16:9", "9:16", "4:3", "3:4"].includes(str(args.aspect_ratio)) ? str(args.aspect_ratio) : "1:1";
      const r = await orPost(d, "/chat/completions", key, { model: await pickImageModel(d), modalities: ["image", "text"], image_config: { aspect_ratio: aspect }, messages: [{ role: "user", content: prompt.slice(0, 4000) }] });
      const j = await r.json() as { choices?: { message?: { images?: { image_url?: { url?: string } }[] } }[] };
      const url = j.choices?.[0]?.message?.images?.[0]?.image_url?.url || "", m = /^data:(image\/[a-z+]+);base64,(.+)$/.exec(url);
      if (!m) throw new HttpError(502, "No picture came back. Try a different description.");
      return { content: [{ type: "image", data: m[2], mimeType: m[1] }] as Content[] };
    }
    case "text_to_speech": {
      const input = str(args.text); if (!input) throw new HttpError(400, "Give the text to read.");
      if (input.length > TTS_MAX_CHARS) throw new HttpError(400, `Keep it under ${TTS_MAX_CHARS} characters, or split it into parts.`);
      const { key } = await planKey(d, userId);
      const r = await orPost(d, "/audio/speech", key, { model: str(args.model) || "hexgrad/kokoro-82m", input, voice: str(args.voice) || "af_heart", response_format: "mp3" });
      const data = Buffer.from(await r.arrayBuffer()).toString("base64");
      if (!data) throw new HttpError(502, "No audio came back. Please try again.");
      return { content: [{ type: "audio", data, mimeType: "audio/mpeg" }] as Content[] };
    }
    default: throw new McpError(-32602, `Unknown tool: ${name}`);
  }
}

/* ---------- JSON-RPC ---------- */
class McpError extends Error { constructor(public code: number, message: string) { super(message); } }
type Rpc = { jsonrpc?: string; id?: string | number | null; method?: string; params?: Record<string, unknown> };
/** One JSON-RPC message (or a batch). Returns null for notifications, which get 202 with no body. */
export async function handleMcp(d: Deps, userId: string, body: unknown, links: { video: (id: string) => string }): Promise<unknown> {
  if (Array.isArray(body)) { const out = (await Promise.all(body.map(b => handleMcp(d, userId, b, links)))).filter(x => x != null); return out.length ? out : null; }
  const m = (body || {}) as Rpc, id = m.id ?? null;
  if (m.id === undefined) return null; // notification (notifications/initialized and the like)
  const ok = (result: unknown) => ({ jsonrpc: "2.0", id, result }), fail = (code: number, message: string) => ({ jsonrpc: "2.0", id, error: { code, message } });
  if (m.jsonrpc !== "2.0" || typeof m.method !== "string") return fail(-32600, "Invalid request");
  try {
    switch (m.method) {
      case "initialize": return ok({ protocolVersion: str(m.params?.protocolVersion) || MCP_PROTOCOL, capabilities: { tools: { listChanged: false } },
        serverInfo: { name: "perri", title: "Perri", version: "1.0.0" },
        instructions: "Perri makes videos, pictures and voice-overs with the user's Perri plan credits. Videos render in the background: call generate_video, then video_status until ready." });
      case "ping": return ok({});
      case "tools/list": return ok({ tools: TOOLS });
      case "tools/call": {
        const name = str(m.params?.name), args = (m.params?.arguments || {}) as Record<string, unknown>;
        try { return ok(await callTool(d, userId, name, args, links)); }
        catch (e) { if (e instanceof McpError) throw e; return ok({ isError: true, content: [{ type: "text", text: (e as Error).message || "Something went wrong." }] }); } // tool errors go back to the model as text
      }
      case "resources/list": return ok({ resources: [] });
      case "prompts/list": return ok({ prompts: [] });
      default: return fail(-32601, `Method not found: ${m.method}`);
    }
  } catch (e) { return fail(e instanceof McpError ? e.code : -32603, (e as Error).message); }
}
export { videoContent };
