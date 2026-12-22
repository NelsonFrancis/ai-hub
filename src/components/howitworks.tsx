/* "How it works" for the Video and Audio studios: three numbered steps down a line, each with a small illustration. */
import type { ReactNode } from "react";
import { Icon, type IconName } from "./ui";

export interface HowStep { title: string; text: string; art: ReactNode }
export function HowItWorks({ kicker, icon, title, intro, steps }: { kicker: string; icon: IconName; title: string; intro: string; steps: HowStep[] }) {
  return (
    <div className="hw">
      <div className="hw-intro"><span className="hw-kicker"><Icon n={icon} />{kicker}</span><h1>{title}</h1><p>{intro}</p></div>
      <ol className="hw-steps">{steps.map((s, i) =>
        <li key={s.title}><span className="hw-dot">{i + 1}</span><div className="hw-body"><b>{s.title}</b><span>{s.text}</span><div className="hw-art" aria-hidden="true">{s.art}</div></div></li>)}</ol>
    </div>
  );
}

export const VideoHow = () => <HowItWorks kicker="Video" icon="film" title="From an idea to a finished clip"
  intro="Add who and where, describe the shot, and pick from every top video model. Up to 45 seconds a clip, depending on the model."
  steps={[
    { title: "Add references", text: "Characters, places and props you want to stay the same. Tag them in the prompt with @.",
      art: <><span className="hw-chip character">@Mira</span><span className="hw-chip location">@Gate hall</span><span className="hw-chip prop">@Iron torch</span></> },
    { title: "Describe the shot", text: "Say what happens in plain words, then pick the model, length, shape and quality.",
      art: <><span className="hw-line"><i />Mira lifts the torch as the gate opens…</span><span className="hw-pills"><em>10s</em><em>16:9</em><em>720p</em><em>Sound on</em></span></> },
    { title: "Generate and keep the best", text: "It takes a minute or two. Download the take you like, or reuse the prompt and try again.",
      art: <span className="hw-film"><span /><span className="on"><Icon n="play" /></span><span /></span> },
  ]} />;

export const AudioHow = () => <HowItWorks kicker="Audio" icon="mic" title="Lifelike voice-overs in a minute"
  intro="Write the words, or upload a recording to re-voice or translate. Choose from top voice models in English, Hindi, Marathi, Tamil and more."
  steps={[
    { title: "Write or upload", text: "Type exactly what to read, or add a recording to re-voice or translate.",
      art: <span className="hw-line"><i />Since you're a winner, you'll want to hear…</span> },
    { title: "Choose a model and voice", text: "Choose a model and a voice, and describe how it should sound.",
      art: <><span className="hw-chip character">Emily</span><span className="hw-pills"><em>Warm</em><em>British</em><em>Excited</em></span></> },
    { title: "Play, keep, download", text: "Every take lands in History with its waveform. Like the best one and download the MP3.",
      art: <span className="ap-how-wave">{Array.from({ length: 48 }, (_, t) => <i key={t} style={{ height: `${20 + Math.round(70 * Math.abs(Math.sin(t * 0.7) * Math.cos(t * 0.23)))}%` }} />)}</span> },
  ]} />;
