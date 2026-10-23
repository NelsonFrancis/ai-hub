# Going live: MongoDB + Google/email sign-in + Razorpay + Render

What you get once this is set up:
- **Accounts (optional for users).** Sign in with Google or an emailed 6-digit code. Signed-in users' chats, memory, bots and skills sync across their devices.
- **Paid plans, in the visitor's currency.** Four tiers (Starter, Creator, Pro, Studio) priced in INR, USD, EUR, GBP, AED, SGD, AUD and CAD. The customer signs in, picks a plan and pays through Razorpay: UPI or card in India, international card elsewhere. The server then creates an OpenRouter key capped at the plan's monthly AI budget ($1.40 for Starter up to $56 for Studio), and the app stores it on its own. The plan appears on every device the customer signs in on.
- **Prices live in one file:** `server/pricing.ts`. The server creates the matching Razorpay plans itself the first time someone buys, so you never create plans by hand. Changing a price creates a new plan; existing subscribers keep their old price.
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
- `users`, `subscriptions` and `payments` are readable copies for reporting and a future admin panel. They're kept up to date at every sign-in, purchase, renewal and cancellation, and existing data is copied in on each start.
  - `users`: one row per email address (signing in again updates it). Contains email, name, phone, sign-up date, last sign-in and method, and the current plan.
  - `subscriptions`: plan, price, currency, status, months paid, and the start and end dates.
  - `payments`: one row per successful charge, with amount, currency and date. Revenue is calculated from this collection.
  - They never contain card details, OpenRouter keys or sign-in tokens.

## 2. Google sign-in (10 min)
1. Go to https://console.cloud.google.com and create a project, e.g. "Perri".
2. **APIs & Services → OAuth consent screen.** Choose External, then fill in:
   - app name **Perri** (this is the name Google shows on the sign-in screen and in its "You shared data with…" email), logo and support email
   - logo
   - your privacy policy URL (`https://perri.in/privacy.html`)
   - your terms URL (`https://perri.in/terms.html`)
   
   Scopes: only the defaults (email, profile, openid). Publish the app when you go live.
3. **Credentials → Create credentials → OAuth client ID → Web application.**
   - **Authorised JavaScript origins:** `http://localhost:5173`, `http://localhost:8080`, `https://perri.in`, `https://www.perri.in` and `https://ai-hub-XXXX.onrender.com` (your Render address, for testing before the domain is live).
   - No redirect URIs are needed.
4. Copy the **Client ID** (ends in `.apps.googleusercontent.com`). This is `GOOGLE_CLIENT_ID`. No client secret is needed.

### Facebook sign-in (optional, 15 min)
The "Continue with Facebook" button appears once `FACEBOOK_APP_ID` and `FACEBOOK_APP_SECRET` are set.
1. https://developers.facebook.com → **My Apps → Create app** → use case **Authenticate and request data from users with Facebook Login** → name it **Perri**.
2. **Facebook Login → Settings:** turn on **Login with the JavaScript SDK**. Under **Allowed domains for the JavaScript SDK**, add `perri.in`, `www.perri.in` and `localhost`. Add `https://perri.in/` as a **Valid OAuth redirect URI**.
3. **App settings → Basic:**
   - **App domains:** `perri.in`.
   - **Privacy policy:** `https://perri.in/privacy.html`.
   - **Terms:** `https://perri.in/terms.html`.
   - **User data deletion → Data deletion instructions URL:** `https://perri.in/privacy.html#delete-data`.
   - **Icon and category:** the Perri logo, category Productivity.
4. Copy the **App ID** (`FACEBOOK_APP_ID`) and the **App secret** (`FACEBOOK_APP_SECRET`; keep it secret, server only).
5. Only `public_profile` and `email` are used. Neither needs app review.
6. **Go live:** switch the app from **Development** to **Live**. Meta may ask for business verification first. While it's in Development, only you and the testers you add can sign in.

Accounts are matched by email, so someone who signs in with Facebook and with Google (same email) gets the same Perri account. A Facebook account without an email address is told to use Google or an email code instead.

## 3. Email sign-in codes with Resend (10 min, needs a domain)
1. Sign up at https://resend.com. The free tier covers 3,000 emails a month.
2. **Domains → Add domain** → `perri.in`, then add the DNS records it shows at your domain registrar and wait for "Verified".
3. **API keys → Create.** This is `RESEND_API_KEY`.
4. `EMAIL_FROM` is e.g. `Perri <login@perri.in>`. It must be on the verified domain.

No domain yet? Skip this step. Google sign-in still works, and the email option simply doesn't appear.

## 4. OpenRouter (5 min)
1. Add credit ($50 or more to start).
2. **Settings → Management keys → Create.** This is `OPENROUTER_MANAGEMENT_KEY`. It can create keys, so **never** share it or put it in the app.
3. Turn on a low-balance alert. Keep the balance above the total monthly allowance of all active customers.

## 5. Razorpay (20 min, Test Mode first)
1. **Account & Settings → API keys → Generate.** These are `RAZORPAY_KEY_ID` and `RAZORPAY_KEY_SECRET`.
2. **To sell outside India:** ask Razorpay (Dashboard → Account & Settings → International payments, or support) to **enable International Payments, including international cards on Subscriptions**. KYC must be complete. Until this is approved, only INR purchases will work.
3. You do **not** create plans. The server creates "Perri Starter", "Perri Pro" and so on in each currency automatically, the first time a customer picks it. They appear under Subscriptions → Plans. Each subscription runs for 12 monthly charges (1 year); after that Razorpay marks it completed and the app asks the customer to buy again.
4. The webhook is created in step 7, after the site has a URL.

Good to know:
- Outside India, recurring payments work by card only. UPI is India-only.
- Razorpay pays you out in INR, converted at the rate on the day of each payment.
## 6. Deploy to Render (15 min)
1. Push this folder to a **private GitHub repo**.
2. Go to https://render.com, then **New → Blueprint** and pick the repo. Render reads `render.yaml`.
3. Fill in the secrets it asks for (all listed in `.env.example`):
   - `SESSION_SECRET` is generated for you.
   - For `KEY_ENCRYPTION_SECRET`, type 40 or more random characters and **save a copy somewhere safe**. Changing it later makes stored customer keys unreadable.
4. When the deploy finishes, open `https://ai-hub-XXXX.onrender.com/api/health`. It should show `{"ok":true}`.
5. **Connect perri.in:** in Render go to **Settings → Custom domains** and add both `perri.in` and `www.perri.in`.
   - At your domain registrar, add the DNS records Render shows: usually an `A` record for `perri.in` and a `CNAME` for `www`.
   - Wait for Render to show "Verified". Render then issues the HTTPS certificate on its own.
   - Check that https://perri.in/api/health shows `{"ok":true}`.

Use the **Starter** instance (about $7/month) for real customers. Free instances go to sleep, which makes Razorpay webhooks and the first sign-in of the day slow.

## 7. Razorpay webhook (5 min)
1. **Webhooks → Add new webhook.**
   - URL: `https://perri.in/api/razorpay-webhook`
   - Secret: type a long random password. Add it in Render as `RAZORPAY_WEBHOOK_SECRET`, then redeploy.
2. Events:
   - `subscription.charged`
   - `subscription.activated`
   - `subscription.halted`
   - `subscription.cancelled`
   - `subscription.completed`
   - `subscription.paused`
   - `subscription.resumed`
   - `order.paid` (under Orders — for one-time credit top-ups)

## 8. Test the whole flow (Test Mode)
1. Open the site → **Sign in to sync** → Continue with Google, or use an email code.
2. Start a chat. Open the site on your phone, sign in, and check the chat appears within a minute.
3. **Plans & credits → Get Starter** (INR) → pay with a Razorpay **test** UPI ID or test card. The app should say the Starter plan is active.
4. In OpenRouter → Keys you'll see "Perri · Starter · you@email" with a $1.40 limit. In Razorpay → Subscriptions → Plans you'll see "Perri Starter" in INR.
5. Switch the currency on the Plans page to USD and buy again with an **international test card**. A USD plan appears in Razorpay. This only works once international payments are enabled.
6. On your phone, refresh. The plan is there with no restore step needed.
7. In Razorpay, cancel the test subscriptions. The key becomes **disabled** within seconds.

## 9. Go live
1. Complete Razorpay KYC. Ask Razorpay to enable **Subscriptions** on your live account.
2. Switch to **Live Mode**, create the webhook again, and replace the 3 Razorpay values (key ID, key secret, webhook secret) in Render. Live plans are created automatically, like in Test Mode.
3. Review the prices in `server/pricing.ts`, especially the EUR, GBP, AED, SGD, AUD and CAD amounts, which are suggestions converted from USD.
4. Fill in your business name, address and email in `public/terms.html`, `public/refund.html` and `public/privacy.html`, and get them reviewed.
5. Publish the Google consent screen.

## Day-to-day
- **Refunds** are done in the Razorpay dashboard. Cancelling the subscription disables the key automatically.
- **A customer lost access:** they sign in with the same email they paid with. Older buyers who never signed in can still use "Restore" with their email and the `sub_…` ID from their receipt.
- **Account deletion:** users can do it themselves (sidebar → their name → Delete account). It's blocked while a plan is active, so they cancel first. Billing records are kept for tax and refunds.
- **Things to watch:** your OpenRouter balance, failed webhooks (Razorpay → Webhooks shows delivery status) and Render logs.

## Local development
```bash
npm install
npm run dev              # app on http://localhost:5173 + API on :8080 (sign-in codes print in this terminal)
```
That works with no setup: without a `.env`, the API uses temporary in-memory storage and payments stay switched off.
To use your real services, copy `.env.example` to `.env`, fill in what you have (e.g. `MONGODB_URI`, `GOOGLE_CLIENT_ID`, Razorpay **test** keys), and restart.
```bash
cp .env.example .env
```
No accounts at all? `npm run dev:mock` runs everything on http://localhost:8095 with in-memory storage and fake Razorpay, OpenRouter, Google and email.

## Run the tests
```bash
npm test                 # billing, accounts, sync and HTTP security tests
npm run typecheck
npm run lint
```

## Admin panel (perri.in/admin)
1. Sign up on Perri (Google or email code) with the email you want to use as admin.
2. Render → your service → **Environment** → add `ADMIN_EMAILS` = that email (several: comma-separated, e.g. `info@perri.in, you@gmail.com`) → Save. Locally, add the same line to `.env`.
3. Open **https://perri.in/admin** and sign in. Admin access needs a sign-in within the last 12 hours.

What it shows (read-only): users and sign-ups, paying customers by plan, conversion, monthly recurring revenue, revenue by month and type (first payments, renewals, top-ups) per currency, subscriptions (renewing, cancelling, ending soon, payment failed, cancelled, finished), payments with date filters, the OpenRouter balance, referrals and videos. Users and payments can be exported as CSV. Each customer's detail shows this month's credits used, read live from OpenRouter. Every admin request is recorded in the `admin_log` collection. Chats are never shown.
