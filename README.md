# AI Hub v14: React + TypeScript, Node server with MongoDB, Razorpay plans

Every AI in one place (ChatGPT, Claude, Gemini, Grok, DeepSeek… via OpenRouter) plus free offline AI (Llama, Qwen, Gemma via Ollama or LM Studio).

- **Optional accounts:** sign in with Google or an emailed code to sync chats, memory, bots and skills across devices.
- **Paid plans:** Razorpay subscriptions. A capped OpenRouter key is created and delivered to the app automatically and follows the user to every device.
- **Works without signing in:** everything stays in the browser, as before.

## Run it
```bash
npm install          # once
npm run dev:mock     # everything locally with fake services → http://localhost:8095
npm run dev:server   # real API (needs .env) → http://localhost:8080
npm run dev          # app with hot reload → http://localhost:5173 (calls the API on :8080)
npm run build        # type-check + build ONE self-contained file: dist/index.html
npm start            # production server (serves dist/ + /api)
npm test             # server tests
npm run lint
```
**Going live (MongoDB Atlas, Google, Resend, Razorpay, Render): see `SETUP.md`.**

## Project structure
| File | What it does |
|---|---|
| `src/data.ts` | Bots, 49 work modes & portable skills, palettes, setup-guide models, plans |
| `src/types.ts` | TypeScript types for everything |
| `src/lib/state.ts` | App state, storage (IndexedDB), toasts, small utilities |
| `src/lib/catalog.ts` | Model catalogue (OpenRouter + local AI), bots, modes, routing rules |
| `src/lib/content.ts` | Safe Markdown rendering (DOMPurify), backup validation, SKILL.md import/export |
| `src/lib/actions.ts` | All behaviour: sending, streaming, compare, versions, memory, settings, offline mode |
| `src/lib/billing.ts` | Razorpay Checkout, plan activation, credits |
| `src/lib/account.ts` | Sign in (Google / email code), sign out, delete account |
| `src/lib/sync.ts` | Chat & profile sync for signed-in users |
| `src/components/*.tsx` | The screens: sidebar, composer, chat, explore, plans, dialogs, sign-in, setup guide |
| `server/core.ts` | Billing logic: subscriptions, webhooks, capped keys (platform-independent) |
| `server/auth.ts` | Accounts, sessions, email codes, Google sign-in |
| `server/sync.ts` | Sync endpoint |
| `server/app.ts` | HTTP routes, cookies, security checks, static files |
| `server/mongo.ts` | MongoDB storage · `server/memory.ts` in-memory storage for tests |
| `server/index.ts` | Production entry point |
| `server/tests/` | Tests for billing, accounts, sync and HTTP security |
| `dev/mock-server.ts` | Local server with fake Razorpay/OpenRouter/Google/email |
| `public/` | App icons, WhatsApp preview image, manifest, offline service worker, legal pages |

## Security notes
- **Sessions:** a random token in an httpOnly, SameSite=Lax, Secure cookie. Only its hash is stored. Requests that change data must come from the site's own origin and be JSON.
- **Email codes:** 6 digits, valid 10 minutes, one use, 5 wrong tries, rate-limited per email and per IP.
- **Customer keys:** encrypted in the database (AES-256-GCM). Razorpay payments and webhooks are signature-checked.
- **Never synced:** your own API key, the plan key, spending and local-AI settings. Synced data is validated on both server and client.
- **Content-Security-Policy** in `index.html` only allows OpenRouter, Razorpay, Google sign-in, Google Fonts and localhost (Ollama).
- **AI replies** are sanitised; remote images are never auto-loaded.

## Change the site address
Search `aihub-kapil.netlify.app` in `index.html` and `src/lib/actions.ts` and replace it with your domain.
