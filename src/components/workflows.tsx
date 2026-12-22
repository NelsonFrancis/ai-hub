/* Workflows: ready-made pipelines. Each Run opens the real feature with the right starting point — nothing here spends
   credits by itself. */
import { useStore, emit } from "../lib/state";
import * as A from "../lib/actions";
import * as C from "../lib/create";
import * as St from "../lib/story";
import * as Au from "../lib/audio";
import { Icon } from "./ui";
import { PageHero } from "./hero";

const COLOR: Record<string, string> = { Story: "blue", Video: "purple", Audio: "teal", Image: "amber", Export: "pink" };

type Flow = { id: string; group: string; name: string; line: string; steps: string[]; run?: () => void; flagship?: boolean };
const focus = (id: string) => setTimeout(() => document.getElementById(id)?.focus(), 60);
const STORYBOARD = "A storyboard sheet: a 2×2 grid of four panels, one per story beat, clean pencil-and-ink style with soft grey shading, panel numbers in the corners. Story: ";

/** Open the Story editor on a new story, at the Script panel. */
const newStory = () => { C.setTab("episode"); A.goView("create"); St.st.detail = false; St.newStory(); St.st.panel = "script"; emit(); focus("stScript"); };
const FLOWS: Flow[] = [
  { id: "assets", group: "Story", name: "Script to assets", flagship: true,
    line: "Paste a script and get everything production needs in one go: every character and look, location, vehicle, prop, item and creature — with the names the script uses and the episodes that need each one.",
    steps: ["Script", "Break down", "Sheets", "Approve"], run: newStory },
  { id: "conductor", group: "Story", name: "Episode Conductor",
    line: "One script, end to end: Perri plans the clips, chains each from the last frame of the one before, and checks every seam.",
    steps: ["Script", "Plan clips", "Render the chain", "Review seams"], run: newStory },
  { id: "motion", group: "Story", name: "Script to motion", line: "Paste a script and get video clips timed to it, one per beat.",
    steps: ["Script", "Clips", "Download"], run: newStory },
  { id: "refs", group: "Video", name: "Reference sheets", line: "Characters, locations and props saved once, then tagged with @ in any prompt so they look the same every time.",
    steps: ["Pictures", "Name and describe", "Tag with @"],
    run: () => { C.setTab("video"); A.goView("create"); void C.openRef("video", "character"); } },
  { id: "narration", group: "Audio", name: "Audio narration", line: "Any script read out in a lifelike voice — English, Hindi and more.",
    steps: ["Script", "Voice", "MP3"],
    run: () => { Au.draft.mode = "tts"; A.goView("audio"); focus("auText"); } },
  { id: "translate", group: "Audio", name: "Dub into another language", line: "Translate a script or recording and have it read in the new language.",
    steps: ["Text or recording", "Translate", "Read aloud"],
    run: () => { Au.draft.mode = "translate"; A.goView("audio"); focus("auText"); } },
  { id: "storyboard", group: "Image", name: "Storyboard", line: "A 2×2 storyboard grid, one panel per beat — the quickest way to plan a scene before rendering video.",
    steps: ["Story", "Grid", "Make it a video"],
    run: () => { C.draft.imgPrompt = STORYBOARD; C.setTab("image"); A.goView("create"); emit(); focus("crImagePrompt"); } },
  { id: "premiere", group: "Export", name: "Premiere Pro export", line: "A timeline file with your clips, captions and shot markers, ready to edit.", steps: ["Clips", "Timeline", "Premiere"] },
];

export function Workflows() {
  useStore();
  return (
    <div className="wf" id="workflowsPage">
      <PageHero hl="Workflows" after="that run end to end" sub="Ready-made pipelines. Pick one and Perri opens the right tools with everything set up." />
      <div className="wf-grid">{FLOWS.map((f, i) => (
        <article key={f.id} className={"wf-card g-" + COLOR[f.group] + (f.flagship ? " flag" : "")} id={"wf-" + f.id} data-aos="fade-up" data-aos-delay={String(Math.min(i, 6) * 60)}>
          <div className="wf-top"><span className="wf-group">{f.group}</span>{f.flagship && <span className="wf-flag">Flagship</span>}{!f.run && <span className="au-soon">Coming soon</span>}</div>
          <h2>{f.name}</h2><p>{f.line}</p>
          <ol className="wf-steps">{f.steps.map(s => <li key={s}>{s}</li>)}</ol>
          <button type="button" className={f.run ? "vs-go wf-run" : "btn wf-run"} disabled={!f.run} onClick={f.run}>{f.run ? <><Icon n="play" />Run</> : "Coming soon"}</button>
        </article>))}</div>
      <p className="wf-foot">A fully automatic Conductor — posters, a sound pass and packaging in one run — is on the way.</p>
    </div>
  );
}
