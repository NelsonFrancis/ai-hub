/* Core data types for Perri. */
export type Sector = [id: string, name: string, icon: string, color: string];

export interface Bot {
  id: string; emoji: string; name: string; desc: string; model: string;
  prompt: string; starters: string[];
}
export interface Mode {
  id: string; sector: string; icon: string; name: string; desc: string;
  prompt?: string; starters: string[]; best?: string;
  portable?: boolean; steps?: string; check?: string; out?: string;
}
/** A mode resolved for display (built-in, portable skill, custom skill or bot). */
export interface ResolvedMode extends Mode { prompt: string; color: string; custom?: boolean }
export interface Skill { id: string; icon: string; name: string; desc: string; steps: string; check: string; out: string; starters: string[] }
export interface Palette { id: string; name: string; desc: string; accent: string; light: string[]; dark: string[] }
export interface GuideModel { tag: string; name: string; gb: number; ramMin: number; ramGood: number; good: string; extra?: string; vision?: boolean }
export interface OsInfo { label: string; app: number; appNote: string; osReq: string; where: string; ram: string; disk: string; term: string; origins: string; restart: string }

export interface Model {
  id: string; name: string; created: number; pin: number; pout: number; ctx: number;
  /** the model's longest reply, in tokens (OpenRouter top_provider.max_completion_tokens) */
  maxOut?: number;
  /** can create images (OpenRouter output_modalities includes "image") */
  imgOut?: boolean;
  /** USD per output image token (OpenRouter pricing.image_output), for image models */
  pimg?: number;
  img: boolean; file: boolean; desc: string; local?: boolean;
}
export interface Attachment { kind: "image" | "pdf" | "text"; name: string; data: string }
export interface Version { bot: string; model: string; mode?: string; content: string; cost?: number; error: boolean; ms?: number }
export interface MultiItem { bot: string; model?: string; content: string; cost?: number; ms?: number; error?: boolean; streaming?: boolean; rev?: number; /** images the model created */ atts?: Attachment[]; /** pages a web-search answer cited */ sources?: { url: string; title: string }[]; web?: boolean }
/** A video in a reply: draft (settings to confirm) → pending / in_progress → completed (file kept in this browser) or failed. */
export interface VideoJob { status: "draft" | "pending" | "in_progress" | "completed" | "failed"; prompt: string; duration: number; resolution: string; aspectRatio: string; jobId?: string; cost?: number; error?: string }
export interface Message {
  role: "user" | "assistant" | "note" | "multi";
  content: string;
  atts?: Attachment[]; to?: string[];
  bot?: string; model?: string; mode?: string; cost?: number; ms?: number;
  error?: boolean; streaming?: boolean;
  versions?: Version[]; vi?: number;
  items?: MultiItem[]; chosen?: number;
  /** this reply searched the web; sources = the pages it cited */
  web?: boolean; sources?: { url: string; title: string }[];
  /** a video Claude Opus 5.5 planned in this reply (rendered by Wan 3.0 once the user clicks Create) */
  video?: VideoJob;
  rev?: number;
}
export interface Chat {
  id: string; title: string; bot: string; mode: string; messages: Message[];
  updated: number; draft: string; draftAtts: Attachment[]; pinned?: boolean;
  /** old per-chat "always search" switch — no longer used (search is decided per message, see lib/web.ts) */
  web?: boolean;
}
export interface MemoryItem { id: string; text: string; added: number }

export interface Plan { packageId: string; packageName: string; credits: number; subscriptionId: string; token: string; email: string; status: "created" | "active" | "halted" | "cancelled" | "completed" | "paused"; monthsLeft?: number;
  /** Cancelled by the customer: won't renew, keeps working until endsAt (ms). */
  cancelAtEnd?: boolean; endsAt?: number;
  /** When the paid month ends and the plan renews (ms); unused credits expire then. Unknown on older plans until their next charge. */
  renewsAt?: number;
  /** Referral bonus credits added to this month's allowance. */
  bonusCredits?: number;
  /** Credits bought as top-ups this month. */
  topupCredits?: number }
export interface AppState {
  lastMode: string; voiceLang: string; apiKey: string; /** free-trial key (server/trial.ts) — used only without a plan key */ trialKey?: string; theme: "system" | "light" | "dark"; palette: string;
  sysExtra: string; lastBot: string; favorites: string[]; recent: string[]; bots: Bot[]; skills: Skill[];
  chats: Chat[]; current: string | null; memory: MemoryItem[]; useMem: boolean; autoMem: boolean;
  spend: Record<string, number>;
  localOn: boolean; localUrl: string; offline: boolean; guideRam?: number; guideStep?: number;
  plan: Plan | null;
  /** Currency chosen on the Plans page ("" = detect from the browser). */
  currency: string;
  /** Create page: the open tab, and what was made there (files live in videostore, not here) */
  createTab?: "image" | "video" | "episode";
  creations?: Creation[];
  /** Audio page: voice-overs made (MP3s live in videostore) */
  audios?: AudioItem[];
  /** Seamless Episode workflow (lib/episode.ts) */
  episodes?: Episode[];
  /** Story editor: workflows the user made or customised */
  storyWorkflows?: StoryWorkflow[];
  /** Create page reference library: named characters, locations and props (pictures live in videostore) */
  elements?: RefElement[];
}
/** A voice-over made on the Audio page. */
export interface AudioItem { id: string; mode: "tts" | "change" | "translate"; text: string; model: string; voice: string; lang?: string; status: "busy" | "ready" | "failed"; error?: string; createdAt: number ; liked?: boolean }
/** A reusable reference. images: keys of its pictures in the media store ("el:<id>:<n>"). */
export interface RefElement { id: string; kind: "character" | "location" | "prop"; name: string; desc: string; images: string[]; createdAt: number }
/** One render of an episode clip. */
export interface EpisodeTake { jobId?: string; status: "pending" | "in_progress" | "completed" | "failed"; prompt: string; fromFrame: boolean; createdAt: number; estCredits?: number; error?: string }
/** The review of the seam from a clip into the next one. checks: one mark per SEAM_CHECKS item. */
export interface SeamReview { status: "pending" | "passed" | "flagged"; checks: ("" | "ok" | "flag")[]; note: string }
export interface EpisodeClip {
  id: string; shot: string; handoff: string; seconds: number;
  /** starts a new scene: not chained to the previous clip's last frame */
  sceneCut: boolean;
  takes: EpisodeTake[]; chosen: number;
  /** the clip before it changed since this one was made, so its start frame no longer matches */
  stale?: boolean;
  /** the seam out of this clip into the next */
  seam: SeamReview;
  /** Blocking: where the clip happens, and the state card — where each character is at the END of the clip */
  locationId?: string;
  state?: Record<string, CastState>;
}
/** A character on the top-down map: position 0–1, facing in degrees (0 = up/north, clockwise). */
export interface CastState { x: number; y: number; facing: number; present: boolean; note: string }
export interface CastMember { id: string; name: string; look: string; prop: string; propHand: "left" | "right" | ""; color: string }
export interface MapProp { id: string; label: string; x: number; y: number; w: number; h: number }
/** cameraSide: which side of the action line the camera stays on (1 or -1, by the line's direction). */
export interface EpisodeLocation { id: string; name: string; desc: string; props: MapProp[]; line?: { x1: number; y1: number; x2: number; y2: number }; cameraSide: 1 | -1 }
export interface ContinuityRule { id: string; text: string; scope: "show" | "scene" | "clip"; locationId?: string; clipId?: string; locked: boolean }
export interface Episode {
  id: string; title: string; script: string; model: string; resolution: string; aspect: string; seconds: number; clips: EpisodeClip[]; createdAt: number;
  cast?: CastMember[]; locations?: EpisodeLocation[]; rules?: ContinuityRule[];
  /** Story editor: character, creature, location and prop sheets — approved ones join the reference library */
  sheets?: StorySheet[];
}
/** A design sheet in a Story. images: keys in the media store ("sheet:<id>:<n>"). */
export interface StorySheet {
  id: string; kind: "character" | "creature" | "location" | "vehicle" | "prop" | "item"; name: string; desc: string; status: "draft" | "approved" | "rejected"; images: string[]; refId?: string; createdAt: number;
  /** Script breakdown: every name, nickname, title and alias used in the script, word for word */ aliases?: string[];
  /** a costume / age / form variant of this character (its name) */ lookOf?: string;
  /** creatures: size as the script gives it, or an estimate against a 6 ft hero */ scale?: string; scaleEstimated?: boolean;
  /** where it's needed: episode number, on screen or only mentioned, and the line that shows it */ eps?: { ep: number; on: boolean; why: string }[];
  /** never on screen anywhere (dead, historical, only talked about) */ mentionedOnly?: boolean;
  /** something to check by hand (estimated scale, unsure match, carried-over location) */ check?: string;
}
/** One step of a Story workflow; note = extra instruction for that step. */
export interface WorkflowStep { id: string; kind: "extract" | "sheets" | "approve" | "plan" | "render"; note: string }
export interface StoryWorkflow { id: string; name: string; desc: string; steps: WorkflowStep[]; builtIn?: boolean }
/** Something made on the Create page: a video job, or a set of pictures. */
export interface Creation {
  id: string; kind: "video" | "image"; prompt: string; model: string; createdAt: number;
  status: "pending" | "in_progress" | "completed" | "failed";
  /** video: length, quality, shape, sound · image: shape and how many pictures */
  duration?: number; resolution?: string; aspectRatio?: string; audio?: boolean; count?: number;
  jobId?: string; error?: string;
}

/** A "ref" is a model id ("openai/gpt-…"), a local model ("local/llama3.2") or a bot id ("bot_…"). */
export interface Resolved {
  ref: string; kind: "bot" | "model"; name: string; emoji: string; color: string; model: string;
  prompt: string; desc: string; starters: string[]; sub: string;
}
