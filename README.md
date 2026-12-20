# POS Cash-out

A wallet cash-out network: customers hold a wallet balance and withdraw it as cash at an agent's POS terminal using a one-time code or QR. Agents can also take cash deposits (cash-in) and send float to any bank account. Bank transfers go out over NIP through Interswitch/NIBSS.

```
backend/   Node.js + TypeScript + PostgreSQL API (Fastify). Double-entry ledger, all money flows.
admin/     React operations console (agents, terminals, transactions, ledger, fees & limits).
android/   Kotlin + Jetpack Compose terminal app for agents (QR scan, cash-out, cash-in, receipts).
```

## How a cash-out works

1. **Customer** (in their wallet app) enters an amount and their PIN → `POST /cashouts`.
   The amount plus fee moves from their wallet to a hold account, and they get a 6-digit code and a QR, valid for 15 minutes.
2. **Agent** scans the QR on the terminal (or types the customer's phone number and code) → `POST /agent/cashouts/lookup`.
   The terminal shows the amount and the customer's masked name.
3. **Agent** taps Approve → `POST /agent/cashouts/:id/complete`. The held funds move to the agent's float, plus their share of the fee.
   The terminal says **Approved – give the customer ₦X**, and only then does the agent hand over cash.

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

### Android terminal app

Open `android/` in Android Studio (Ladybug or newer), let it sync, and run on a device or emulator. On first launch, enter:

- **Server URL:** `http://10.0.2.2:8080/api/v1/` from the emulator, or your HTTPS URL. Release builds only allow HTTPS.
- **Terminal serial** and **device secret:** from the admin console, under Terminals → Register terminal. The secret is shown once.

Then sign in with the agent's phone number and password.

## Going live: what is still needed

The code handles the money logic. These parts depend on your licence, partners and hardware:

1. **Licence and partner bank.** Holding customer wallet balances requires a CBN licence (MMO, PSB or MFB) or operating under a licensed partner. Agent banking also falls under the CBN agent banking guidelines.
2. **Interswitch / NIBSS integration.** `backend/src/providers/interswitch.ts` already handles the OAuth token, timeouts and the "timeout means pending" rule. Fill in the four `map*` sections from the API specification Interswitch gives you at onboarding (name enquiry, transfer, requery, inbound notification), then set `IMPLEMENTED = true`. Until then the server refuses to start with `BANKING_PROVIDER=interswitch`.
3. **Virtual accounts for funding.** Wallets currently get locally generated 10-digit numbers. Wire `createVirtualAccount()` to your partner bank's or Interswitch's collections product so real transfers land in them.
4. **Customer wallet app.** The API supports it (`/auth/register`, `/wallet`, `/cashouts`, `/transfers/bank`), but there is no customer app yet.
5. **KYC.** Add BVN/NIN verification before raising a customer's tier. Tier upgrades are manual in the console today.
6. **Terminal printer driver.** Pick your hardware and add a `ReceiptPrinter` implementation for its SDK in `android/.../device/ReceiptPrinter.kt`. Until then receipts are shown on screen.
7. **Operations.** HTTPS (TLS) in front of the API, Postgres backups with point-in-time recovery, daily reconciliation of the "Expected settlement balance" against your bank statement, monitoring and alerting on the worker and on unmatched inbound transfers.

## API summary (all under `/api/v1`)

Money is always an integer number of **kobo** (₦1 = 100). Money-moving POSTs need an `Idempotency-Key` header.

| Who | Endpoint |
|---|---|
| anyone | `POST /auth/register`, `POST /auth/login`, `POST /auth/logout`, `GET /health` |
| wallet holder | `GET /me`, `GET /wallet`, `GET /wallet/transactions`, `POST /me/pin`, `GET /banks`, `POST /banks/name-enquiry`, `GET /transfers/quote`, `POST /transfers/bank`, `GET /transfers/:id` |
| customer | `GET /cashouts/quote`, `POST /cashouts`, `GET /cashouts/:id`, `POST /cashouts/:id/cancel` |
| agent (terminal session) | `GET /agent/summary`, `GET /agent/transactions`, `POST /agent/cashouts/lookup`, `POST /agent/cashouts/:id/complete`, `GET /agent/customers/lookup`, `POST /agent/cashins` |
| admin | `/admin/stats`, `/admin/reconciliation`, `/admin/users`, `/admin/agents`, `/admin/terminals`, `/admin/cashouts`, `/admin/payouts`, `/admin/inbound`, `/admin/ledger`, `/admin/audit`, `/admin/settings`, `/admin/users/:id/adjust` |
| provider | `POST /webhooks/inbound-transfer` (HMAC-signed) |
