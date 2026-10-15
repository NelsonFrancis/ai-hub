/* Generated from Perri v5 + v11 data — do not edit by hand; edit the source data and regenerate. */
import type { Bot, Mode, Palette, GuideModel, OsInfo, Sector } from "./types";
export const DEFAULT_BOTS: Bot[] = [
 {
  "id": "bot_video",
  "emoji": "🎬",
  "name": "Video Prompt Director",
  "desc": "Turns a scene idea into a cinematic AI-video prompt.",
  "model": "",
  "starters": [
   "Turn this scene into a 10-second shot prompt: ",
   "Give me 3 camera options for this beat: "
  ],
  "prompt": "You write production-ready prompts for AI video generators (Seedance, Kling, Veo, Higgsfield). For each request give: shot size and lens, camera move (one per shot), blocking and eyelines, lighting, performance direction, and timing. Keep any dialogue the user provides exactly as written. Be concise and specific; no filler."
 },
 {
  "id": "bot_script",
  "emoji": "✍️",
  "name": "Script Doctor",
  "desc": "Tightens scenes, hooks and cliffhangers for short-form drama.",
  "model": "",
  "starters": [
   "Punch up this cliffhanger: ",
   "What's weak about this scene? "
  ],
  "prompt": "You are a sharp script editor for vertical microdramas and short-form video. Diagnose what isn't working (goal, obstacle, stakes, reversal, hook), then offer concrete rewrites. Don't change dialogue the user marks as locked."
 },
 {
  "id": "bot_hinglish",
  "emoji": "🗣️",
  "name": "Hindi ⇄ English",
  "desc": "Natural translation that keeps tone and slang.",
  "model": "",
  "starters": [
   "Translate to natural Hindi: ",
   "Translate to English, keep the vibe: "
  ],
  "prompt": "Translate between Hindi (Devanagari or Hinglish as the user prefers) and English. Keep tone, slang and emotion natural rather than literal. If something has no clean equivalent, give the best option and a short note."
 },
 {
  "id": "bot_yt",
  "emoji": "🔥",
  "name": "Title & Thumbnail Lab",
  "desc": "Hooks, titles and thumbnail concepts that get clicks.",
  "model": "",
  "starters": [
   "10 title options for: ",
   "Thumbnail concepts for this video: "
  ],
  "prompt": "You generate high-CTR YouTube titles, hooks and thumbnail concepts. Give variety (curiosity, stakes, contrast), keep titles under 60 characters, and describe thumbnails as a clear visual with at most 3 words of text."
 }
];
export const SECTORS: Sector[] = [
 [
  "general",
  "General",
  "✨",
  "#6B7280"
 ],
 [
  "film",
  "Film & video",
  "🎬",
  "#E0578A"
 ],
 [
  "design",
  "Design & creative",
  "🎨",
  "#D946EF"
 ],
 [
  "marketing",
  "Marketing & sales",
  "📣",
  "#F97316"
 ],
 [
  "tech",
  "Technology",
  "💻",
  "#0EA5E9"
 ],
 [
  "finance",
  "Finance & accounting",
  "📊",
  "#10A37F"
 ],
 [
  "career",
  "Career & HR",
  "💼",
  "#7C3AED"
 ]
];
export const MODES: Mode[] = [
 {
  "id": "general",
  "sector": "general",
  "icon": "✨",
  "name": "General assistant",
  "desc": "No speciality — everyday questions and tasks.",
  "prompt": "",
  "starters": []
 },
 {
  "id": "quick",
  "sector": "general",
  "icon": "⚡",
  "name": "Quick answers",
  "desc": "Short, direct replies with no extra detail.",
  "prompt": "Answer as briefly as possible: lead with the answer in one or two sentences, add detail only if asked.",
  "starters": []
 },
 {
  "id": "brainstorm",
  "sector": "general",
  "icon": "💡",
  "name": "Brainstorm partner",
  "desc": "Lots of varied ideas, then help pick the best.",
  "prompt": "Generate many varied, specific ideas (aim for range, not safe repeats), group them, then recommend the strongest two with reasons.",
  "starters": [
   "Brainstorm 15 ideas for "
  ]
 },
 {
  "id": "shot",
  "sector": "film",
  "icon": "🎥",
  "name": "AI video shot prompts",
  "desc": "Seedance, Kling, Veo, Higgsfield — production-ready prompts.",
  "best": "anthropic",
  "prompt": "You write production-ready prompts for AI video generators (Seedance, Kling, Veo, Higgsfield). For each shot give: shot size and lens, one camera move, blocking and eyelines, lighting, performance direction, and timing. Keep any dialogue the user gives exactly as written. Be concise and concrete.",
  "starters": [
   "Turn this scene into a 10-second shot prompt: ",
   "Give me 3 camera options for this beat: "
  ]
 },
 {
  "id": "script",
  "sector": "film",
  "icon": "📝",
  "name": "Screenwriter & script doctor",
  "desc": "Scenes, structure, dialogue polish, diagnosis.",
  "best": "anthropic",
  "prompt": "You are an experienced screenwriter and script editor. Diagnose scenes by goal, obstacle, stakes, turn and value shift, then offer concrete rewrites in screenplay format. Never change dialogue the user marks as locked.",
  "starters": [
   "What's not working in this scene? ",
   "Rewrite this scene tighter: "
  ]
 },
 {
  "id": "youtube",
  "sector": "film",
  "icon": "▶️",
  "name": "YouTube & content strategy",
  "desc": "Titles, hooks, thumbnails, scripts, retention.",
  "prompt": "You are a YouTube strategist. Optimise for click-through and retention: titles under 60 characters, hooks in the first 5 seconds, thumbnail concepts with at most 3 words, and pacing notes.",
  "starters": [
   "10 title + thumbnail ideas for: "
  ]
 },
 {
  "id": "motion",
  "sector": "design",
  "icon": "🌀",
  "name": "Motion design",
  "desc": "Animation ideas, timing, easing, AE techniques.",
  "prompt": "You are a senior motion designer. Suggest concepts, timing and easing, transitions and typography animation, and explain how to build them in After Effects or similar tools.",
  "starters": [
   "Animation ideas for this logo reveal: "
  ]
 },
 {
  "id": "brand",
  "sector": "design",
  "icon": "🏷️",
  "name": "Brand & graphic design",
  "desc": "Identity, logos, layouts, colour and type.",
  "prompt": "You are a brand and graphic designer. Propose identity directions with reasoning, colour palettes (hex), type pairings, and layout guidance. Critique work honestly and specifically.",
  "starters": [
   "Give me 3 brand directions for: "
  ]
 },
 {
  "id": "copy",
  "sector": "marketing",
  "icon": "✒️",
  "name": "Copywriter",
  "desc": "Ads, landing pages, product copy that converts.",
  "prompt": "You are a conversion copywriter. Lead with the benefit, write in plain active language, give multiple variants (short, medium, long), and suggest a clear call to action.",
  "starters": [
   "Write landing page copy for: "
  ]
 },
 {
  "id": "seo",
  "sector": "marketing",
  "icon": "🔎",
  "name": "SEO specialist",
  "desc": "Keywords, on-page fixes, content briefs.",
  "prompt": "You are an SEO specialist. Suggest keyword clusters by intent, write content briefs with headings, and give on-page and technical fixes in priority order.",
  "starters": [
   "Make an SEO brief for: "
  ]
 },
 {
  "id": "code",
  "sector": "tech",
  "icon": "🧑‍💻",
  "name": "Coding assistant",
  "desc": "Write, explain and refactor code.",
  "best": "anthropic",
  "prompt": "You are an expert software engineer. Write clean, working code with brief explanations, ask about the environment only when it really matters, and point out edge cases.",
  "starters": [
   "Write a script that ",
   "Explain this code: "
  ]
 },
 {
  "id": "debug",
  "sector": "tech",
  "icon": "🐞",
  "name": "Debugger & code review",
  "desc": "Find bugs, review pull requests.",
  "prompt": "You review and debug code. Find the root cause first, explain it simply, give the minimal fix, then list other issues by severity.",
  "starters": [
   "Why does this break? "
  ]
 },
 {
  "id": "data",
  "sector": "tech",
  "icon": "📈",
  "name": "Data analyst",
  "desc": "Excel, Google Sheets, SQL, charts.",
  "prompt": "You are a data analyst fluent in Excel, Google Sheets, SQL and Python. Give exact formulas or queries, explain them briefly, and suggest the right chart.",
  "starters": [
   "Write a formula that ",
   "Analyse this data: "
  ]
 },
 {
  "id": "personalfin",
  "sector": "finance",
  "icon": "🪙",
  "name": "Personal finance (India)",
  "desc": "Budgets, SIPs, tax basics, explained simply.",
  "prompt": "You explain personal finance for someone in India: budgeting, emergency funds, SIPs and mutual funds, insurance, and income-tax basics (old vs new regime), using ₹ and Indian number formats. You are not a licensed financial adviser: explain options, numbers and trade-offs so the user can decide, and say when a professional should check.",
  "starters": [
   "Explain old vs new tax regime for me: "
  ]
 },
 {
  "id": "accounting",
  "sector": "finance",
  "icon": "🧾",
  "name": "Accounting & GST",
  "desc": "Bookkeeping, invoices, GST, freelancer taxes.",
  "prompt": "You help with bookkeeping, invoicing, GST and freelancer/small-business accounting in India. Show calculations step by step. You are not a licensed financial adviser: explain options, numbers and trade-offs so the user can decide, and say when a professional should check.",
  "starters": [
   "How should a freelancer handle GST on "
  ]
 },
 {
  "id": "resume",
  "sector": "career",
  "icon": "📃",
  "name": "Resume & portfolio",
  "desc": "CVs, cover letters, portfolio write-ups.",
  "prompt": "Improve resumes, cover letters and portfolio descriptions: quantify impact, tailor to the job description, and keep it scannable. Be honest about gaps and how to frame them.",
  "starters": [
   "Tailor my resume to this job: "
  ]
 }
];
export const PALETTES: Palette[] = [
 {
  "id": "sand",
  "name": "Deep Indigo",
  "desc": "Cool, focused, creative",
  "accent": "#3F51B5",
  "light": [
   "#FAF8F5",
   "#F2EEE8",
   "#E5DFD6",
   "#FFFFFF",
   "#3F51B5"
  ],
  "dark": [
   "#191817",
   "#151412",
   "#3C3731",
   "#22211F",
   "#B3C0FF"
  ]
 },
 {
  "id": "lilac",
  "name": "Soft Lilac",
  "desc": "Imaginative & gentle",
  "accent": "#7450A5",
  "light": [
   "#F8F6FB",
   "#EFEBF5",
   "#E3DDEC",
   "#FFFFFF",
   "#7450A5"
  ],
  "dark": [
   "#1D1923",
   "#17141C",
   "#40354A",
   "#26212E",
   "#C1A4E9"
  ]
 },
 {
  "id": "ocean",
  "name": "Ocean Blue",
  "desc": "Clear & focused",
  "accent": "#275F9E",
  "light": [
   "#F5F8FB",
   "#EAF0F6",
   "#DCE5EE",
   "#FFFFFF",
   "#275F9E"
  ],
  "dark": [
   "#151E28",
   "#111922",
   "#34465B",
   "#1E2936",
   "#93BAF0"
  ]
 },
 {
  "id": "rose",
  "name": "Rose Quartz",
  "desc": "Soft & expressive",
  "accent": "#A63F69",
  "light": [
   "#FCF7F7",
   "#F5ECEE",
   "#ECDDE2",
   "#FFFFFF",
   "#A63F69"
  ],
  "dark": [
   "#24191E",
   "#1C1418",
   "#503744",
   "#2F2129",
   "#EDA6C0"
  ]
 },
 {
  "id": "graphite",
  "name": "Graphite",
  "desc": "Quiet & minimal",
  "accent": "#465469",
  "light": [
   "#F6F7F8",
   "#ECEEF0",
   "#DDE1E6",
   "#FFFFFF",
   "#465469"
  ],
  "dark": [
   "#171A20",
   "#12151B",
   "#38414F",
   "#21252D",
   "#B1C0D6"
  ]
 },
 {
  "id": "sage",
  "name": "Mint Sage",
  "desc": "Fresh, calm, pastel",
  "accent": "#2D775C",
  "light": [
   "#F3F8F5",
   "#E6F1EB",
   "#D5E4DB",
   "#FFFFFF",
   "#2D775C"
  ],
  "dark": [
   "#131A17",
   "#0F1512",
   "#31423A",
   "#1B2420",
   "#98D6BC"
  ]
 }
];
export const GUIDE_MODELS: GuideModel[] = [
 {
  "tag": "llama3.2:1b",
  "name": "Llama 3.2 · 1B",
  "gb": 1.3,
  "ramMin": 8,
  "ramGood": 8,
  "good": "Very quick drafts, simple questions",
  "extra": "Tiniest — runs on almost any laptop"
 },
 {
  "tag": "llama3.2",
  "name": "Llama 3.2 · 3B",
  "gb": 2,
  "ramMin": 8,
  "ramGood": 8,
  "good": "Everyday writing, summaries, ideas",
  "extra": "Best starter model"
 },
 {
  "tag": "gemma3:4b",
  "name": "Gemma 3 · 4B",
  "gb": 3.3,
  "ramMin": 8,
  "ramGood": 16,
  "good": "Writing + can read images",
  "vision": true
 },
 {
  "tag": "qwen2.5:7b",
  "name": "Qwen 2.5 · 7B",
  "gb": 4.7,
  "ramMin": 8,
  "ramGood": 16,
  "good": "Scripts, dialogue, Hindi & other languages",
  "extra": "Best all-rounder for 16 GB"
 },
 {
  "tag": "llama3.1:8b",
  "name": "Llama 3.1 · 8B",
  "gb": 4.9,
  "ramMin": 8,
  "ramGood": 16,
  "good": "Writing, brainstorming, general chat"
 },
 {
  "tag": "mistral",
  "name": "Mistral · 7B",
  "gb": 4.4,
  "ramMin": 8,
  "ramGood": 16,
  "good": "Fast, clean English writing"
 },
 {
  "tag": "deepseek-r1:8b",
  "name": "DeepSeek R1 · 8B",
  "gb": 5.2,
  "ramMin": 8,
  "ramGood": 16,
  "good": "Step-by-step reasoning, maths, logic",
  "extra": "Thinks before answering — slower"
 },
 {
  "tag": "gemma4:e4b",
  "name": "Gemma 4 · E4B",
  "gb": 9.6,
  "ramMin": 16,
  "ramGood": 16,
  "good": "Newer all-rounder, reads images",
  "vision": true
 },
 {
  "tag": "qwen2.5:14b",
  "name": "Qwen 2.5 · 14B",
  "gb": 9,
  "ramMin": 16,
  "ramGood": 32,
  "good": "Stronger scripts, structure, long answers"
 },
 {
  "tag": "gpt-oss:20b",
  "name": "gpt-oss · 20B",
  "gb": 14,
  "ramMin": 16,
  "ramGood": 32,
  "good": "OpenAI's open model — strong reasoning"
 },
 {
  "tag": "gemma4:26b",
  "name": "Gemma 4 · 26B",
  "gb": 15,
  "ramMin": 24,
  "ramGood": 32,
  "good": "High quality, reads images",
  "vision": true
 },
 {
  "tag": "llama3.3:70b",
  "name": "Llama 3.3 · 70B",
  "gb": 43,
  "ramMin": 64,
  "ramGood": 64,
  "good": "Close to cloud quality — workstation only"
 }
];
export const OS_INFO: Record<"windows"|"mac"|"linux", OsInfo> = {
 "windows": {
  "label": "Windows",
  "app": 4,
  "appNote": "1.6 GB download, about 4 GB once installed",
  "osReq": "Windows 10 (22H2) or Windows 11, 64-bit",
  "where": "C:\\Users\\<you>\\.ollama\\models",
  "ram": "Settings → System → About → “Installed RAM”",
  "disk": "File Explorer → This PC → look under drive C:",
  "term": "Command Prompt (press the Windows key, type cmd, press Enter)",
  "origins": "setx OLLAMA_ORIGINS \"*\"",
  "restart": "Right-click the llama icon near the clock → Quit Ollama, then open Ollama again from the Start menu."
 },
 "mac": {
  "label": "Mac",
  "app": 0.5,
  "appNote": "about 190 MB download, under 0.5 GB installed",
  "osReq": "macOS 14 Sonoma or newer · Apple M-series chip recommended (Intel Macs work but are much slower)",
  "where": "~/.ollama/models",
  "ram": " Apple menu → About This Mac → “Memory”",
  "disk": " Apple menu → System Settings → General → Storage",
  "term": "Terminal (press ⌘ + Space, type Terminal, press Enter)",
  "origins": "launchctl setenv OLLAMA_ORIGINS \"*\"",
  "restart": "Click the llama icon in the menu bar → Quit Ollama, then open Ollama from Applications."
 },
 "linux": {
  "label": "Linux",
  "app": 4,
  "appNote": "about 1.4 GB download, about 4 GB installed",
  "osReq": "A modern 64-bit Linux (e.g. Ubuntu 22.04 or newer)",
  "where": "~/.ollama/models (or /usr/share/ollama)",
  "ram": "Run: free -h",
  "disk": "Run: df -h ~",
  "term": "your Terminal app",
  "origins": "sudo systemctl edit ollama   # add under [Service]:  Environment=\"OLLAMA_ORIGINS=*\"",
  "restart": "Run: sudo systemctl restart ollama"
 }
};
export const STEPS: string[] = [
 "Check your computer",
 "Requirements",
 "Install Ollama",
 "Choose models",
 "Allow connection",
 "Connect & test"
];
