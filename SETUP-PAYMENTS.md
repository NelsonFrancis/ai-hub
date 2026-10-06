# Going live with automatic plans (Razorpay + OpenRouter + Netlify)

What happens automatically once this is set up:
1. Customer picks a plan → pays by UPI/card in Razorpay's window.
2. Server verifies the payment and **creates a capped OpenRouter key** for them ($2 Basic, $7 Creator).
3. The app **receives and stores the key itself** — the customer never sees or pastes it.
4. Each month Razorpay renews → the key gets a **fresh allowance** (no rollover).
   Payment fails / cancelled → the key is **disabled**. Paid again → **re-enabled**.

> ⚠️ Netlify's drag-and-drop upload does **not** run server functions. Deploy with GitHub or the Netlify CLI (step 4).
> Do everything in **Razorpay Test Mode** first.

## 1. OpenRouter (5 min)
1. Add credit to your OpenRouter account ($50+ to start).
2. Settings → **Management keys** → Create → copy it. This is `OPENROUTER_MANAGEMENT_KEY`.
   It can create keys, so **never** put it in the app or share it.
3. Turn on a low-balance alert. Keep your balance above the total of all active customers' monthly allowances.

## 2. Razorpay (20 min, Test Mode first)
1. **Subscriptions → Plans → Create plan**:
   - "AI Hub Basic" — ₹500, every 1 month → copy the `plan_…` ID → `RAZORPAY_PLAN_BASIC`
   - "AI Hub Creator" — ₹1,500, every 1 month → `RAZORPAY_PLAN_CREATOR`
2. **Account & Settings → API keys → Generate** → `RAZORPAY_KEY_ID` and `RAZORPAY_KEY_SECRET`.
3. **Webhooks → Add new webhook**
   - URL: `https://YOUR-SITE.netlify.app/api/razorpay-webhook`
   - Secret: type a long random password → `RAZORPAY_WEBHOOK_SECRET`
   - Events: `subscription.charged`, `subscription.activated`, `subscription.halted`, `subscription.cancelled`, `subscription.completed`, `subscription.paused`, `subscription.resumed`

## 3. One more secret
`KEY_ENCRYPTION_SECRET` — any random text of 32+ characters. It encrypts customer keys in storage.
Don't change it later, or saved keys can't be restored.

## 4. Deploy to Netlify
**Easiest: GitHub** — put this folder in a private GitHub repo → Netlify → Add new site → Import from GitHub.
Netlify reads `netlify.toml` and builds automatically.

**Or the command line:**
```bash
npm install
npx netlify login
npx netlify init                 # create/link the site
npx netlify deploy --prod
```
Then **Site configuration → Environment variables** → add all 7 values from `.env.example` → redeploy.

## 5. Test the whole flow (Test Mode)
1. Open your site → Plans & credits → Get Basic → pay with a Razorpay **test** UPI ID or test card.
2. The app should say "Basic plan active — 2,000 credits ready" and chat should work.
3. In OpenRouter → Keys you'll see "AI Hub · Basic · customer@email" with a $2 limit.
4. In Razorpay, cancel that test subscription → the key becomes **disabled** within seconds.
5. On another browser: Plans → "Already bought? Restore" → email + `sub_…` ID → works.

## 6. Go live
Switch Razorpay to **Live Mode**, create the same 2 plans and the webhook again, and replace the 5 Razorpay values with the live ones.
Fill in your business name, address and email in `public/terms.html` and `public/refund.html`, and get them reviewed.

## Day-to-day
- **Refunds:** done in the Razorpay dashboard. Cancelling the subscription disables the key automatically.
- **Customer lost access:** they use "Restore purchase" with their email + subscription ID.
- **Watch:** OpenRouter balance; failed webhooks (Razorpay → Webhooks shows delivery status).

## Run the tests
```bash
npm test               # 15 billing tests (payments, webhooks, renewals, races, encryption)
npm run typecheck
npm run dev:billing    # local test server with fake Razorpay/OpenRouter at http://localhost:8095
```
