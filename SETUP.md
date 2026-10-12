# Going live: MongoDB + Google/email sign-in + Razorpay + Render

What you get once this is set up:
- **Accounts (optional for users).** Sign in with Google or an emailed 6-digit code. Signed-in users' chats, memory, bots and skills sync across their devices.
- **Paid plans.** The customer signs in, picks a plan and pays by UPI or card through Razorpay. The server then creates a capped OpenRouter key ($2 for Basic, $7 for Creator) and the app stores it on its own. The plan appears on every device the customer signs in on.
- **Renewals and cancellations.** Each monthly renewal gives a fresh allowance with no rollover. A failed payment or a cancellation disables the key, and paying again re-enables it.

> Do everything in **Razorpay Test Mode** first. Steps 1–6 take about an hour.

## 1. MongoDB Atlas (10 min)
1. Sign up at https://www.mongodb.com/atlas and **Create a cluster**.
   - The free **M0** tier is enough to start.
   - Choose **AWS, Singapore (ap-southeast-1)**. It's next to the Render region used below.
2. **Database Access → Add new database user.** Use a password login, choose a long password, and give it the role *Read and write to any database*.
3. **Network Access → Add IP address → Allow access from anywhere** (`0.0.0.0/0`). Render doesn't give your app a fixed IP address.
4. **Connect → Drivers** and copy the `mongodb+srv://…` string. Put your password into it. This is `MONGODB_URI`.

The app creates its collections and indexes itself on first start:
- `kv` holds accounts, sessions, sign-in codes, billing records and profiles.
- `chats` holds synced chats.

## 2. Google sign-in (10 min)
1. Go to https://console.cloud.google.com and create a project, e.g. "AI Hub".
2. **APIs & Services → OAuth consent screen.** Choose External, then fill in:
   - app name and support email
   - logo
   - your privacy policy URL (`https://YOUR-SITE/privacy.html`)
   - your terms URL (`https://YOUR-SITE/terms.html`)
   
   Scopes: only the defaults (email, profile, openid). Publish the app when you go live.
3. **Credentials → Create credentials → OAuth client ID → Web application.**
   - **Authorised JavaScript origins:** `http://localhost:5173`, `http://localhost:8080`, `https://ai-hub-XXXX.onrender.com` and your own domain (after step 6).
   - No redirect URIs are needed.
4. Copy the **Client ID** (ends in `.apps.googleusercontent.com`). This is `GOOGLE_CLIENT_ID`. No client secret is needed.

## 3. Email sign-in codes with Resend (10 min, needs a domain)
1. Sign up at https://resend.com. The free tier covers 3,000 emails a month.
2. **Domains → Add domain** (e.g. `yourdomain.com`), then add the DNS records it shows at your domain registrar and wait for "Verified".
3. **API keys → Create.** This is `RESEND_API_KEY`.
4. `EMAIL_FROM` is e.g. `AI Hub <login@yourdomain.com>`.

No domain yet? Skip this step. Google sign-in still works, and the email option simply doesn't appear.

## 4. OpenRouter (5 min)
1. Add credit ($50 or more to start).
2. **Settings → Management keys → Create.** This is `OPENROUTER_MANAGEMENT_KEY`. It can create keys, so **never** share it or put it in the app.
3. Turn on a low-balance alert. Keep the balance above the total monthly allowance of all active customers.

## 5. Razorpay (20 min, Test Mode first)
1. **Subscriptions → Plans → Create plan:**
   - "AI Hub Basic": ₹500 every 1 month. Its `plan_…` ID is `RAZORPAY_PLAN_BASIC`.
   - "AI Hub Creator": ₹1,500 every 1 month. Its ID is `RAZORPAY_PLAN_CREATOR`.
2. **Account & Settings → API keys → Generate.** These are `RAZORPAY_KEY_ID` and `RAZORPAY_KEY_SECRET`.
3. The webhook is created in step 7, after the site has a URL.

## 6. Deploy to Render (15 min)
1. Push this folder to a **private GitHub repo**.
2. Go to https://render.com, then **New → Blueprint** and pick the repo. Render reads `render.yaml`.
3. Fill in the secrets it asks for (all listed in `.env.example`):
   - `SESSION_SECRET` is generated for you.
   - For `KEY_ENCRYPTION_SECRET`, type 40 or more random characters and **save a copy somewhere safe**. Changing it later makes stored customer keys unreadable.
4. When the deploy finishes, open `https://ai-hub-XXXX.onrender.com/api/health`. It should show `{"ok":true}`.
5. Optional: add your own domain under **Settings → Custom domains**. Then add it to Google's authorised origins (step 2.3).

Use the **Starter** instance (about $7/month) for real customers. Free instances go to sleep, which makes Razorpay webhooks and the first sign-in of the day slow.

## 7. Razorpay webhook (5 min)
1. **Webhooks → Add new webhook.**
   - URL: `https://YOUR-SITE/api/razorpay-webhook`
   - Secret: type a long random password. Add it in Render as `RAZORPAY_WEBHOOK_SECRET`, then redeploy.
2. Events:
   - `subscription.charged`
   - `subscription.activated`
   - `subscription.halted`
   - `subscription.cancelled`
   - `subscription.completed`
   - `subscription.paused`
   - `subscription.resumed`

## 8. Test the whole flow (Test Mode)
1. Open the site → **Sign in to sync** → Continue with Google, or use an email code.
2. Start a chat. Open the site on your phone, sign in, and check the chat appears within a minute.
3. **Plans & credits → Get Basic** → pay with a Razorpay **test** UPI ID or test card. The app should say the Basic plan is active.
4. In OpenRouter → Keys you'll see "AI Hub · Basic · you@email" with a $2 limit.
5. On your phone, refresh. The plan is there with no restore step needed.
6. In Razorpay, cancel the test subscription. The key becomes **disabled** within seconds.

## 9. Go live
1. Complete Razorpay KYC. Ask Razorpay to enable **Subscriptions** on your live account.
2. Switch to **Live Mode**, create the same 2 plans and the webhook again, and replace the 5 Razorpay values in Render.
3. Fill in your business name, address and email in `public/terms.html`, `public/refund.html` and `public/privacy.html`, and get them reviewed.
4. Publish the Google consent screen.

## Day-to-day
- **Refunds** are done in the Razorpay dashboard. Cancelling the subscription disables the key automatically.
- **A customer lost access:** they sign in with the same email they paid with. Older buyers who never signed in can still use "Restore" with their email and the `sub_…` ID from their receipt.
- **Account deletion:** users can do it themselves (sidebar → their name → Delete account). It's blocked while a plan is active, so they cancel first. Billing records are kept for tax and refunds.
- **Things to watch:** your OpenRouter balance, failed webhooks (Razorpay → Webhooks shows delivery status) and Render logs.

## Local development
```bash
npm install
cp .env.example .env     # fill in at least MONGODB_URI and SESSION_SECRET
npm run dev:server       # API on http://localhost:8080 (email codes print here)
npm run dev              # app on http://localhost:5173 (calls the API above)
```
No accounts at all? `npm run dev:mock` runs everything on http://localhost:8095 with in-memory storage and fake Razorpay, OpenRouter, Google and email.

## Run the tests
```bash
npm test                 # billing, accounts, sync and HTTP security tests
npm run typecheck
npm run lint
```
