# POS Cash-out

A wallet cash-out network: customers hold a wallet balance and withdraw it as cash at an agent's POS terminal using a one-time code or QR. Agents can also take cash deposits (cash-in) and send float to any bank account. Bank transfers go out over NIP through Interswitch/NIBSS.

```
backend/   Node.js + TypeScript + PostgreSQL API (Fastify). Double-entry ledger, all money flows.
admin/     React operations console (agents, terminals, transactions, ledger, fees & limits).
android/   Kotlin + Jetpack Compose terminal app for agents (QR scan, cash-out, cash-in, receipts).
```

## How a payment works (scan-to-pay, agent phone offline)

The agent's phone needs **no internet** to receive payments. The customer's phone does need internet, because that is where the money moves.

1. **Agent** (offline) types the amount and picks *Cash withdrawal* or *Goods / services*. The phone shows a one-time QR code.
2. **Customer** scans it with the POS Pay app (Customer mode), checks the agent's name, and pays with their PIN.
   The server takes the money from the customer's wallet and puts it in the agent's wallet in the same database transaction.
3. The customer's app shows a **receipt QR** signed with the server's private key (ECDSA P-256).
4. **Agent** scans the receipt. The phone checks the signature with the server's public key, which it downloaded at sign-in.
   It also checks the receipt answers a QR this phone showed, for the same amount, and has never been used.
   Then it shows **PAID ✓ – give ₦X cash** (or hand over the goods).

Why money can't be lost:
- The money is never stored on the phone, only in the agent's wallet on the server. A lost, broken or offline phone doesn't lose it.
- A fake or edited receipt fails the signature check. A screenshot of an old receipt is rejected as "already used", and a receipt for another agent or amount is rejected.
- Each QR can be paid only once (unique per agent and nonce). Retries from the customer's app never charge twice.
- There is no limit on what an agent can receive. Customers' spending is limited only by their KYC tier, as the law requires.
- When the agent's phone is online, *Sync* updates the wallet balance and shows any payment that arrived but wasn't scanned.

The older "cash-out code" flow (the customer creates a code and the agent enters it, with the agent online) is still in the API and admin console.

Safety rules built in:

- **No double payout:** completing is atomic and idempotent. If the terminal loses the response and retries, it gets the same receipt back.
- **No brute-forcing codes:** after 3 wrong codes, the customer's pending codes are cancelled and refunded. Terminals are rate-limited.
- **Expiry:** a worker expires unused codes and returns the funds.
- **Bank transfers:** a timeout is never treated as a failure. Funds stay on hold and the worker re-queries the switch until it gives a final answer.
- **Ledger:** every movement is a balanced journal entry. The database rejects unbalanced entries and any edit or delete of ledger history, and accounts cannot go negative. The admin overview runs a reconciliation check.
- **Limits:** CBN-style KYC tier limits (daily debit, max balance), per-transaction min/max and agent daily limits, all editable in the admin console.
- **Security:** PINs and passwords are hashed with scrypt, with lockout after repeated failures. Agents can only sign in from a registered terminal that is assigned to them, and blocking a terminal kills its session. Admin actions are audit-logged.

## Run it locally

Requirements: Node 20+, PostgreSQL 14+.

```bash
createdb pos && createdb pos_test
cd backend
cp .env.example .env                  # set CODE_HMAC_SECRET, WEBHOOK_SECRET
npm install
npm run migrate
npm run seed:demo                     # dev only: demo admin, agent, terminal, customers, activity
npm run dev                           # API on http://localhost:8080/api/v1
```

```bash
cd admin && npm install && npm run dev   # console on http://localhost:5173/admin/
```

The demo seed prints the logins. The admin is `08000000000` / `admin-password-123`.

To serve the console from the API in production, run `npm run build` in `admin/`. The API then serves `admin/dist` at `/admin/`.

Tests run against a real Postgres database (`pos_test`):

```bash
cd backend && npm test
```

### Android app (POS Pay: agent and customer modes)

Open `android/` in Android Studio (Ladybug or newer), let it sync, and run on any Android phone (Android 5.1+). On first launch choose **agent** or **customer**.

Agent mode: register the phone in the admin console (Terminals → Register terminal; any serial name, e.g. `KEMI-PHONE-1`), then on the phone enter:

- **Server URL:** `http://10.0.2.2:8080/api/v1/` from the emulator, or your HTTPS URL. Release builds only allow HTTPS.
- **Terminal serial** and **device secret:** from the admin console, under Terminals → Register terminal. The secret is shown once.

Then sign in once with internet. After that the phone receives payments offline.

Customer mode: sign in or create an account, fund the wallet (bank transfer to the account number, or cash-in at an agent), then *Scan to pay*.

Production needs a fixed receipt-signing key: set `RECEIPT_SIGNING_KEY` (see `.env.example`). Keep it secret; anyone with it could forge receipts.

## Put it online (Render, test money mode)

`render.yaml` deploys the server, the admin console and a PostgreSQL database in one go.

1. Create an account at render.com (sign up with GitHub).
2. Click **New → Blueprint**, choose this repository, and click **Apply**.
3. When asked, enter **ADMIN_PHONE** (your phone number) and **ADMIN_PASSWORD** (12+ characters). This becomes your admin login.
4. Wait for the deploy to finish (about 5 minutes). Your address looks like `https://pos-pay-xxxx.onrender.com`.
   - Admin console: `https://<your address>/admin/`
   - Server URL to type in the app: `https://<your address>/api/v1/`

It starts in **TEST MONEY MODE**: everything works on real phones, but all money is pretend. Fund wallets from the admin console with "Adjust balance". On the free plan the server sleeps after 15 minutes without use, and the free database is deleted after 30 days.

To switch to real money later: set `TEST_MONEY_MODE` to `0`, `BANKING_PROVIDER` to `interswitch` with its credentials, and set `RECEIPT_SIGNING_KEY`. The server refuses to start if any of these are inconsistent.

## Going live: what is still needed

The code handles the money logic. These parts depend on your licence, partners and hardware:

1. **Licence and partner bank.** Holding customer wallet balances requires a CBN licence (MMO, PSB or MFB) or operating under a licensed partner. Agent banking also falls under the CBN agent banking guidelines.
2. **Interswitch / NIBSS integration.** `backend/src/providers/interswitch.ts` already handles the OAuth token, timeouts and the "timeout means pending" rule. Fill in the four `map*` sections from the API specification Interswitch gives you at onboarding (name enquiry, transfer, requery, inbound notification), then set `IMPLEMENTED = true`. Until then the server refuses to start with `BANKING_PROVIDER=interswitch`.
3. **Virtual accounts for funding.** Wallets currently get locally generated 10-digit numbers. Wire `createVirtualAccount()` to your partner bank's or Interswitch's collections product so real transfers land in them.
4. **Customer app polish.** Customer mode covers sign-up, balance, scan-to-pay and history. Bank transfers out, PIN change and KYC upgrade screens are not in the app yet (the API supports them).
5. **KYC.** Add BVN/NIN verification before raising a customer's tier. Tier upgrades are manual in the console today.
6. **Terminal printer driver.** Pick your hardware and add a `ReceiptPrinter` implementation for its SDK in `android/.../device/ReceiptPrinter.kt`. Until then receipts are shown on screen.
7. **Operations.** HTTPS (TLS) in front of the API, Postgres backups with point-in-time recovery, daily reconciliation of the "Expected settlement balance" against your bank statement, monitoring and alerting on the worker and on unmatched inbound transfers.

## API summary (all under `/api/v1`)

Money is always an integer number of **kobo** (₦1 = 100). Money-moving POSTs need an `Idempotency-Key` header.

| Who | Endpoint |
|---|---|
| anyone | `GET /keys`, `POST /auth/register`, `POST /auth/login`, `POST /auth/logout`, `GET /health` |
| wallet holder | `GET /me`, `GET /wallet`, `GET /wallet/transactions`, `POST /me/pin`, `GET /banks`, `POST /banks/name-enquiry`, `GET /transfers/quote`, `POST /transfers/bank`, `GET /transfers/:id` |
| customer | `POST /payments/preview`, `POST /payments`, `GET /payments`, `GET /payments/:id`, `GET /cashouts/quote`, `POST /cashouts`, `GET /cashouts/:id`, `POST /cashouts/:id/cancel` |
| agent (terminal session) | `GET /agent/offline-profile`, `GET /agent/payments`, `GET /agent/summary`, `GET /agent/transactions`, `POST /agent/cashouts/lookup`, `POST /agent/cashouts/:id/complete`, `GET /agent/customers/lookup`, `POST /agent/cashins` |
| admin | `/admin/stats`, `/admin/reconciliation`, `/admin/users`, `/admin/agents`, `/admin/terminals`, `/admin/cashouts`, `/admin/payouts`, `/admin/inbound`, `/admin/ledger`, `/admin/audit`, `/admin/settings`, `/admin/users/:id/adjust` |
| provider | `POST /webhooks/inbound-transfer` (HMAC-signed) |

## Practice mode (no internet, no real money)

On the app's start screen, tap **Practice mode**. Everything runs on the phone with no server and no internet:

- You start with ₦100,000 of practice money. Use **Add money** to top up.
- **Receive**: create a QR. A second phone in practice mode scans it and pays, then you scan its receipt QR. With one phone, tap **Pretend the customer paid**.
- **Pay**: scan another practice phone's QR.
- **Transfer**: send to any 10-digit account at the built-in **Practice Bank**, then open **Practice Bank** to see that account's balance go up. To see it on another phone, that phone opens **Practice Bank → Receive a transfer** and scans the slip QR shown after the transfer (each slip works once).
- Creating an account (agent or customer mode) needs the server to be online. Until it is, the app says it can't reach the server.

Every screen and receipt says **PRACTICE – NO REAL MONEY**. Practice codes and real codes are separate and can't be used in place of each other. Practice mode never shows real bank names, and screenshots are blocked.

## Run the server on your laptop (no card, no hosting)

This runs the full server on your own laptop in **TEST MONEY MODE** (pretend money, mock bank). Phones on the same Wi-Fi can create accounts and pay. It comes with its own database, so you don't need to install PostgreSQL.

1. Install **Node.js 22 LTS** from https://nodejs.org.
2. Download this project: on GitHub, **Code → Download ZIP**, then unzip it.
3. Open the `laptop` folder and start it:
   - **Windows:** double-click `start-windows.bat`.
   - **Mac:** right-click `start-mac.command` → Open.
   - **Linux / any terminal:** `cd laptop && npm install && npm start`.
4. The first start builds everything, which takes a few minutes. Then it prints:
   - the **address to type on the phone**, like `http://192.168.1.5:8080/api/v1/`
   - the **admin dashboard** link and admin password (also saved in `laptop/data/secrets.json`).
5. On the phone, open the app, choose customer or agent, tap **Server settings**, type the address, then create an account or sign in.

Keep the window open while you use it. Your data stays in `laptop/data` between restarts. Agents and terminals are created by the admin in the dashboard. Pretend money is added to wallets from the dashboard too.

Notes: the phone and laptop must be on the same Wi-Fi. If Windows asks about the firewall, allow private networks. The laptop's address can change when you reconnect to Wi-Fi, so check the window for the current one. The connection is plain http on your Wi-Fi, which the test app allows; the release app accepts https only.

## Put it online free with no card (Vercel + Neon), from your phone

The server runs on Vercel's free plan with a free Neon database. It is always in **TEST MONEY MODE** (pretend money, mock bank). It makes its own secrets and database tables. You only choose the admin login.

1. Open **vercel.com** → **Sign Up** → **Hobby** → **Continue with GitHub**.
2. **Add New… → Project**, then **Import** `rick-david`. If it's not listed, tap the option to adjust GitHub access and allow this repository.
3. Open **Environment Variables** and add two:
   - `ADMIN_PHONE` = your phone number, e.g. `08012345678`
   - `ADMIN_PASSWORD` = a password of 12 or more characters
4. Tap **Deploy** and wait for it to finish.
5. In the project, open **Storage → Create Database → Neon** and pick the **Free** plan. **Connect** it to this project.
6. Open **Deployments**, tap **⋯** on the newest one, then **Redeploy**.
7. Check `https://rick-david.vercel.app/api/v1/health` shows `"ok":true`. Use your own address if Vercel gave a different one.

The test app already uses `https://rick-david.vercel.app/api/v1/`. If your address is different, type it in the app under **Server settings**. The admin dashboard is at `/admin/` on the same address.
