# AI Hub

**Every AI in one place.** Chat with ChatGPT, Claude, Gemini, Grok, DeepSeek and hundreds of other models from one simple workspace. Compare their answers side by side, or run free open-source AI on your own computer.

![AI Hub home screen](docs/screenshots/home.png)

## What it does

- **All the major AI models in one app.** The model list comes live from [OpenRouter](https://openrouter.ai), so new models appear automatically, with no update needed.
- **Compare and get a second opinion.** Send one message to up to 3 models at once, or ask another AI to check an answer in one tap.
- **Work modes and bots.** 49 ready-made modes (script doctor, video prompts, coding, tax help…) and your own custom bots and skills, including Claude-compatible `SKILL.md` files.
- **Memory.** Save facts about yourself once, and every AI uses them.
- **Free local AI.** Run Llama, Qwen, Gemma or Mistral on your own computer through Ollama or LM Studio. It's private, free and works offline, and a step-by-step setup guide is built in.
- **Accounts and sync (optional).** Sign in with Google or an emailed code to keep chats, memory and bots in sync across your phone and computer. Without an account, everything stays in your browser.
- **Monthly plans in your currency.** Four plans (Starter, Creator, Pro, Studio), priced in INR, USD, EUR, GBP, AED, SGD, AUD and CAD and paid through Razorpay. Each plan has a hard monthly cap, so a customer can never cost more than they paid.
- **Installs like an app.** It works on desktop and mobile, with voice typing, read-aloud, themes and colour palettes.

| Chat | Plans |
|---|---|
| ![A conversation in AI Hub](docs/screenshots/chat.png) | ![Plans and pricing](docs/screenshots/plans.png) |

## How it works

```
Browser (React app)
  ├─ chats go straight to OpenRouter (cloud AI) or to Ollama / LM Studio (local AI)
  └─ /api → Node server
        ├─ MongoDB Atlas: accounts, sessions, synced chats, billing records
        ├─ Razorpay: subscriptions, payment checks, webhooks
        ├─ OpenRouter: creates a spending-capped key for each paying customer
        └─ Google sign-in / Resend email codes
```

- **What happens when someone pays:**
  1. The customer signs in, picks a plan and pays.
  2. The server checks the payment and creates an OpenRouter key capped at that plan's monthly budget.
  3. The app stores the key automatically, and it follows the user to every device they sign in on.
  4. Each monthly renewal gives a fresh allowance. A failed or cancelled payment switches the key off.
- **Messages never pass through the server.** They go straight from the browser to the AI provider. The server only stores synced chat history for people who sign in.

## Tech stack

React 18 · TypeScript · Vite (builds one self-contained `index.html`) · Node.js · MongoDB · Razorpay · OpenRouter · Google Identity Services · Resend · Render

## Run it locally

```bash
npm install
npm run dev          # app + API with hot reload → http://localhost:5173
```

- **No setup needed to start.** Without a `.env` file, the API uses temporary in-memory storage, sign-in codes print in the terminal, and payments stay off.
- **To connect your real services**, copy `.env.example` to `.env` and fill in what you have. [SETUP.md](SETUP.md) explains each value.

| Command | What it does |
|---|---|
| `npm run dev` | App (port 5173) and API (port 8080) together, with hot reload |
| `npm run dev:mock` | Built app with fake Razorpay, OpenRouter, Google and email: http://localhost:8095 |
| `npm run build` | Type-check and build `dist/index.html` |
| `npm start` | Production server (serves `dist/` and `/api`) |
| `npm test` | Server tests: billing, accounts, sync, security, MongoDB |
| `npm run lint` · `npm run typecheck` | Code checks |

## Going live

[SETUP.md](SETUP.md) walks through every step:
1. MongoDB Atlas
2. Google sign-in
3. Resend email
4. OpenRouter
5. Razorpay, including international payments
6. Deploying to Render with the included `render.yaml`
7. A full test-mode purchase

Plan prices live in one file, [server/pricing.ts](server/pricing.ts). The server creates the matching Razorpay plans automatically.

## Project structure

| Path | What it does |
|---|---|
| `src/App.tsx`, `src/components/` | Screens: sidebar, composer, chat, explore, plans, sign-in, settings, setup guide |
| `src/lib/actions.ts` | App behaviour: sending, streaming, compare, versions, memory, local AI |
| `src/lib/catalog.ts` | Model catalogue (OpenRouter + local), bots, modes, routing |
| `src/lib/billing.ts` | Plans, currencies, Razorpay Checkout, credits |
| `src/lib/account.ts`, `src/lib/sync.ts` | Sign-in and chat sync |
| `src/lib/state.ts`, `src/lib/content.ts` | App state and storage, safe Markdown rendering, backups |
| `src/data.ts` | Built-in bots, work modes, palettes, local-AI guide data |
| `server/pricing.ts` | **Plan prices and credits: the one file to edit** |
| `server/core.ts` | Billing: subscriptions, webhooks, capped keys |
| `server/auth.ts`, `server/sync.ts` | Accounts, sessions, email codes, Google sign-in, sync |
| `server/app.ts`, `server/index.ts` | HTTP routes and security checks; server start-up |
| `server/mongo.ts`, `server/memory.ts` | MongoDB storage; in-memory storage for tests and development |
| `server/tests/` | Automated tests |
| `dev/` | `npm run dev` launcher and the mock server |
| `public/` | Icons, manifest, service worker, privacy, terms and refund pages |

## Security

- **Sign-in sessions** use an httpOnly, SameSite, Secure cookie; only a hash of the session token is stored. Requests that change data must come from the site itself.
- **Email codes** expire after 10 minutes, work once, allow 5 wrong tries and are rate-limited.
- **Customers' OpenRouter keys** are stored encrypted (AES-256-GCM). Razorpay payments and webhooks are signature-checked.
- **A strict Content-Security-Policy** applies. AI replies are sanitised before display, and remote images are never loaded automatically.

## Before launch

- Fill in your business name, address and email in `public/terms.html`, `public/refund.html` and `public/privacy.html`.
- Replace the old site address `aihub-kapil.netlify.app` in `index.html` and `src/lib/actions.ts` with your domain.
