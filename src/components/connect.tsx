/* Connect: use Perri from Claude, Claude Code, ChatGPT or any MCP app with one private link (server/mcp.ts). */
import { useEffect, useState } from "react";
import { useStore, ui, emit, toast } from "../lib/state";
import { api } from "../lib/billing";
import * as A from "../lib/actions";
import { Icon, type IconName } from "./ui";
import { PageHero } from "./hero";

type Client = "claude" | "code" | "chatgpt" | "any";
const CLIENTS: { id: Client; name: string; line: string; steps: string[]; ic: IconName }[] = [
  { id: "claude", ic: "chat", name: "Claude", line: "Ask Claude for a video, a picture or a voice-over.", steps: ["Open Settings → Connectors in Claude.", "Choose “Add custom connector”, name it Perri and paste your link.", "In a chat, turn Perri on from the tools menu and ask away."] },
  { id: "code", ic: "code", name: "Claude Code", line: "Make media from your terminal while you build.", steps: ["Copy the command below.", "Run it in your project folder.", "Ask Claude Code to make a video or a voice-over."] },
  { id: "chatgpt", ic: "screen", name: "ChatGPT", line: "Use Perri from a ChatGPT chat.", steps: ["Turn on Developer mode in ChatGPT Settings → Apps & Connectors → Advanced.", "Create a connector, name it Perri and paste your link (no sign-in needed).", "Pick Perri from the tools menu in a chat."] },
  { id: "any", ic: "spark", name: "Any MCP app", line: "Cursor, VS Code, Windsurf and others that speak MCP.", steps: ["Add a remote MCP server of type “Streamable HTTP”.", "Paste your link as its URL — no other key is needed.", "The tools appear as generate_video, video_status, generate_image, text_to_speech and credits_left."] },
];
/** Coming-soon apps: a two-letter tile in the app's own colours (no logo files). */
const SOON: [string, string, string, string][] = [["Telegram Bot", "Tg", "#229ED9", "#fff"], ["Adobe Photoshop", "Ps", "#001E36", "#31A8FF"], ["Adobe Premiere Pro", "Pr", "#00005B", "#9999FF"],
  ["Adobe After Effects", "Ae", "#00005B", "#D291FF"], ["DaVinci Resolve", "Dv", "#1B1B1F", "#F5A623"], ["Figma", "Fi", "#1E1E1E", "#F24E1E"], ["Blender", "Bl", "#1F1F1F", "#EA7600"]];

async function copy(t: string, what: string) { try { await navigator.clipboard.writeText(t); toast(`${what} copied`); } catch { toast("Couldn't copy — select it and copy by hand."); } }

export function Connect() {
  const { S } = useStore();
  const [client, setClient] = useState<Client>("claude"), [link, setLink] = useState(""), [count, setCount] = useState<number | null>(null), [busy, setBusy] = useState(false);
  const signedIn = !!ui.account.user, hasPlan = !!S.apiKey;
  useEffect(() => { if (signedIn) void api<{ links: number }>("/api/mcp/link").then(r => setCount(r.links)).catch(() => setCount(null)); }, [signedIn]);
  const make = async () => {
    if (!signedIn) { ui.dlg.login = {}; emit(); return; }
    setBusy(true);
    try { const r = await api<{ token: string; links: number }>("/api/mcp/link", {}); setLink(`${location.origin}/api/mcp/${r.token}`); setCount(r.links); }
    catch (e) { toast((e as Error).message); } finally { setBusy(false); }
  };
  const revoke = async () => {
    if (!confirm("Disconnect Perri from every app? Each link you made stops working.")) return;
    setBusy(true);
    try { await api("/api/mcp/link", {}, "DELETE"); setLink(""); setCount(0); toast("Disconnected everywhere"); }
    catch (e) { toast((e as Error).message); } finally { setBusy(false); }
  };
  const c = CLIENTS.find(x => x.id === client)!, cmd = `claude mcp add --transport http perri ${link || "<your link>"}`;
  return (
    <div className="cn" id="connectPage">
      <PageHero before="Use" hl="Perri" after="where you already work" sub={<>Connect. <u>Create.</u> Get more done with your favourite AI tools — same plan, same credits, no separate API key.</>} />
      <div className="cn-clients" role="tablist" aria-label="App">{CLIENTS.map((x, i) => (
        <button key={x.id} type="button" role="tab" aria-selected={client === x.id} className={"cn-client g-" + ["blue", "purple", "teal", "amber"][i]} data-aos="fade-up" data-aos-delay={String(i * 70)} onClick={() => setClient(x.id)}>
          <span className="cn-ic"><Icon n={x.ic} /></span><b>{x.name}</b><span>{x.line}</span><i className="cn-go"><Icon n="arrow" /></i></button>))}</div>
      <div className="cn-body" data-aos="fade-up">
        <section className="vs-card cn-steps" aria-label={`Set up ${c.name}`}>
          <h2><span className="cn-h-ic"><Icon n="plug" /></span>Connect {c.name}</h2>
          <ol>{c.steps.map(s => <li key={s}>{s}</li>)}</ol>
          {client === "code" && <div className="cn-code"><code>{cmd}</code><button type="button" className="vs-mini" disabled={!link} onClick={() => void copy(cmd, "Command")}>Copy</button></div>}
        </section>
        <section className="vs-card cn-link" aria-label="Your connection link">
          <h2>Your connection link</h2>
          {!hasPlan ? <><p>Connect uses your plan's credits, so it needs a plan.</p><button type="button" className="vs-go" onClick={() => A.goView("plans")}>See plans</button></>
            : link ? <>
              <div className="cn-url"><input id="cnLink" readOnly value={link} aria-label="Connection link" onFocus={e => e.target.select()} /><button type="button" className="vs-go" id="cnCopy" onClick={() => void copy(link, "Link")}>Copy</button></div>
              <p className="cn-warn"><Icon n="user" />Keep this link private — anyone with it can use your credits. It's shown only once.</p>
            </> : <>
              <p>One link works in every app. {count ? `You have ${count} active link${count > 1 ? "s" : ""}; a new one doesn't turn the others off.` : ""}</p>
              <button type="button" className="vs-go" id="cnMake" disabled={busy} onClick={() => void make()}>{busy ? "Making…" : "Make my connection link"}</button>
            </>}
          {hasPlan && !!count && <button type="button" className="btn ghost cn-revoke" id="cnRevoke" disabled={busy} onClick={() => void revoke()}>Disconnect everywhere</button>}
          <p className="cn-tools">Tools: <b>generate_video</b>, <b>video_status</b>, <b>generate_image</b>, <b>text_to_speech</b>, <b>credits_left</b></p>
        </section>
      </div>
      <h2 className="cn-soon-h" data-aos="fade-up"><span aria-hidden="true">🚀</span> Coming soon</h2>
      <div className="cn-soon">{SOON.map(([n, t, bg, fg], i) => <span key={n} data-aos="fade-up" data-aos-delay={String(i * 50)}><i style={{ background: bg, color: fg }}>{t}</i>{n}<Icon n="arrow" /></span>)}</div>
    </div>
  );
}
