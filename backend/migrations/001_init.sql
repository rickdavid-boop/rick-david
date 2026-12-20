-- All money is stored in kobo (1 NGN = 100 kobo) as BIGINT. Never use floats for money.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE users (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  role                  text NOT NULL CHECK (role IN ('customer', 'agent', 'admin')),
  phone                 text NOT NULL UNIQUE,
  full_name             text NOT NULL,
  email                 text,
  password_hash         text NOT NULL,
  pin_hash              text,
  kyc_tier              int  NOT NULL DEFAULT 1 CHECK (kyc_tier BETWEEN 1 AND 3),
  status                text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended', 'closed')),
  failed_login_attempts int  NOT NULL DEFAULT 0,
  login_locked_until    timestamptz,
  failed_pin_attempts   int  NOT NULL DEFAULT 0,
  pin_locked_until      timestamptz,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE agents (
  user_id       uuid PRIMARY KEY REFERENCES users(id),
  business_name text NOT NULL,
  address       text,
  state         text,
  lga           text,
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE terminals (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  serial             text NOT NULL UNIQUE,
  model              text,
  agent_id           uuid REFERENCES users(id),
  device_secret_hash text NOT NULL,
  status             text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'blocked')),
  last_seen_at       timestamptz,
  created_at         timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE sessions (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL REFERENCES users(id),
  token_hash  text NOT NULL UNIQUE,
  terminal_id uuid REFERENCES terminals(id),
  ip          text,
  expires_at  timestamptz NOT NULL,
  revoked_at  timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX sessions_user_idx ON sessions(user_id);

-- Ledger -------------------------------------------------------------------
-- 'wallet'  : a user's spendable balance (customer wallet or agent float)
-- 'hold'    : funds reserved for a pending cash-out or bank transfer
-- system    : fee_income, settlement (mirror of the bank settlement account), adjustments
CREATE TABLE accounts (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id       uuid REFERENCES users(id),
  type           text NOT NULL CHECK (type IN ('wallet', 'hold', 'fee_income', 'settlement', 'adjustments')),
  code           text UNIQUE,                 -- set for system accounts
  account_number text UNIQUE,                 -- virtual NUBAN for funding the wallet
  currency       char(3) NOT NULL DEFAULT 'NGN',
  balance        bigint NOT NULL DEFAULT 0,
  allow_negative boolean NOT NULL DEFAULT false,
  created_at     timestamptz NOT NULL DEFAULT now(),
  CHECK (allow_negative OR balance >= 0),
  CHECK ((owner_id IS NULL) = (code IS NOT NULL))
);
CREATE UNIQUE INDEX accounts_owner_type_uq ON accounts(owner_id, type) WHERE owner_id IS NOT NULL;

INSERT INTO accounts (type, code, allow_negative) VALUES
  ('fee_income',  'FEE_INCOME',  false),
  ('settlement',  'SETTLEMENT',  true),
  ('adjustments', 'ADJUSTMENTS', true);

CREATE TABLE journal_entries (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind        text NOT NULL,
  reference   text NOT NULL UNIQUE,
  description text NOT NULL,
  metadata    jsonb NOT NULL DEFAULT '{}',
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE postings (
  id            bigserial PRIMARY KEY,
  entry_id      uuid NOT NULL REFERENCES journal_entries(id),
  account_id    uuid NOT NULL REFERENCES accounts(id),
  amount        bigint NOT NULL CHECK (amount <> 0),
  balance_after bigint NOT NULL,
  memo          text,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX postings_account_idx ON postings(account_id, id DESC);
CREATE INDEX postings_entry_idx ON postings(entry_id);

-- Every journal entry must balance to zero. Checked at COMMIT time.
CREATE FUNCTION check_entry_balanced() RETURNS trigger AS $$
DECLARE total bigint;
BEGIN
  SELECT COALESCE(SUM(amount), 0) INTO total FROM postings WHERE entry_id = NEW.entry_id;
  IF total <> 0 THEN
    RAISE EXCEPTION 'journal entry % is unbalanced (sum=%)', NEW.entry_id, total;
  END IF;
  RETURN NULL;
END $$ LANGUAGE plpgsql;

CREATE CONSTRAINT TRIGGER postings_balanced
  AFTER INSERT ON postings DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION check_entry_balanced();

-- Ledger rows are append-only.
CREATE FUNCTION forbid_change() RETURNS trigger AS $$
BEGIN RAISE EXCEPTION '% is append-only', TG_TABLE_NAME; END $$ LANGUAGE plpgsql;
CREATE TRIGGER postings_immutable BEFORE UPDATE OR DELETE ON postings FOR EACH ROW EXECUTE FUNCTION forbid_change();
CREATE TRIGGER entries_immutable  BEFORE UPDATE OR DELETE ON journal_entries FOR EACH ROW EXECUTE FUNCTION forbid_change();

-- Cash-out (customer withdraws wallet balance as cash at an agent) --------
CREATE TABLE cashout_requests (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reference        text NOT NULL UNIQUE,
  customer_id      uuid NOT NULL REFERENCES users(id),
  amount           bigint NOT NULL CHECK (amount > 0),
  fee              bigint NOT NULL CHECK (fee >= 0),
  agent_commission bigint NOT NULL CHECK (agent_commission >= 0 AND agent_commission <= fee),
  code_hash        text NOT NULL,
  status           text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'completed', 'expired', 'cancelled')),
  failed_attempts  int NOT NULL DEFAULT 0,
  expires_at       timestamptz NOT NULL,
  agent_id         uuid REFERENCES users(id),
  terminal_id      uuid REFERENCES terminals(id),
  cancel_reason    text,
  completed_at     timestamptz,
  created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX cashout_customer_idx ON cashout_requests(customer_id, created_at DESC);
CREATE INDEX cashout_pending_idx ON cashout_requests(expires_at) WHERE status = 'pending';
CREATE INDEX cashout_agent_idx ON cashout_requests(agent_id, completed_at DESC) WHERE agent_id IS NOT NULL;

-- Cash-in (agent takes cash, credits customer wallet from float) ---------
CREATE TABLE cashins (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reference   text NOT NULL UNIQUE,
  agent_id    uuid NOT NULL REFERENCES users(id),
  terminal_id uuid REFERENCES terminals(id),
  customer_id uuid NOT NULL REFERENCES users(id),
  amount      bigint NOT NULL CHECK (amount > 0),
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX cashins_agent_idx ON cashins(agent_id, created_at DESC);

-- Bank transfers out (NIP) -------------------------------------------------
CREATE TABLE payouts (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reference          text NOT NULL UNIQUE,
  user_id            uuid NOT NULL REFERENCES users(id),
  amount             bigint NOT NULL CHECK (amount > 0),
  fee                bigint NOT NULL CHECK (fee >= 0),
  bank_code          text NOT NULL,
  account_number     text NOT NULL,
  account_name       text NOT NULL,
  narration          text,
  name_enquiry_ref   text,
  status             text NOT NULL DEFAULT 'pending'
                     CHECK (status IN ('pending', 'processing', 'successful', 'failed')),
  provider_reference text,
  session_id         text,
  failure_reason     text,
  attempts           int NOT NULL DEFAULT 0,
  next_check_at      timestamptz NOT NULL DEFAULT now(),
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX payouts_user_idx ON payouts(user_id, created_at DESC);
CREATE INDEX payouts_open_idx ON payouts(next_check_at) WHERE status IN ('pending', 'processing');

-- Bank transfers in (credits to virtual accounts) --------------------------
CREATE TABLE inbound_transfers (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider       text NOT NULL,
  session_id     text NOT NULL,
  account_number text NOT NULL,
  amount         bigint NOT NULL CHECK (amount > 0),
  sender_name    text,
  sender_bank    text,
  narration      text,
  status         text NOT NULL CHECK (status IN ('credited', 'unmatched')),
  flags          text[] NOT NULL DEFAULT '{}',
  account_id     uuid REFERENCES accounts(id),
  raw            jsonb NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (provider, session_id)
);

-- Supporting tables ---------------------------------------------------------
CREATE TABLE idempotency_keys (
  user_id         uuid NOT NULL REFERENCES users(id),
  key             text NOT NULL,
  route           text NOT NULL,
  request_hash    text NOT NULL,
  status          text NOT NULL CHECK (status IN ('processing', 'done')),
  response_status int,
  response_body   jsonb,
  created_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, key)
);

CREATE TABLE rate_counters (
  key          text PRIMARY KEY,
  window_start timestamptz NOT NULL,
  count        int NOT NULL
);

CREATE TABLE settings (
  key        text PRIMARY KEY,
  value      jsonb NOT NULL,
  updated_by uuid REFERENCES users(id),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE audit_logs (
  id         bigserial PRIMARY KEY,
  actor_id   uuid REFERENCES users(id),
  action     text NOT NULL,
  target     text,
  ip         text,
  data       jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_created_idx ON audit_logs(created_at DESC);
