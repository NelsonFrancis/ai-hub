import { useEffect, useState } from "react";
import { useStore } from "../lib/state";
import { answer } from "../lib/ask";
import { Dialog } from "./ui";

/** Perri's own confirm / prompt dialog (see lib/ask.ts). */
export function AskDialog() {
  const { ui: u } = useStore(); const a = u.dlg.ask; const [v, setV] = useState("");
  useEffect(() => { setV(a?.input?.value ?? ""); }, [a]);
  const ok = !a?.input || (a.input.mustEqual ? v.trim().toLowerCase() === a.input.mustEqual.toLowerCase() : !!v.trim());
  return (
    <Dialog id="askDlg" open={!!a} onClose={() => answer(null)} labelledBy="askTitle">
      {a && <form className="sheet ask-sheet" onSubmit={e => { e.preventDefault(); if (ok) answer(a.input ? v.trim() : ""); }}>
        <h2 id="askTitle">{a.title}</h2>
        {a.message && <p className="lead">{a.message}</p>}
        {a.input && <div className="f"><label htmlFor="askInput">{a.input.label}</label>
          <input id="askInput" autoFocus autoComplete="off" spellCheck={false} placeholder={a.input.mustEqual} value={v} onChange={e => setV(e.target.value)} /></div>}
        <div className="row"><span style={{ flex: 1 }} />
          <button type="button" className="btn" id="askCancel" onClick={() => answer(null)}>Cancel</button>
          <button type="submit" className={`btn ${a.danger ? "danger solid" : "primary"}`} id="askOk" disabled={!ok} autoFocus={!a.input}>{a.ok}</button></div>
      </form>}
    </Dialog>);
}
