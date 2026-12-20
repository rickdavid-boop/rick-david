-- Keys the server uses to sign payment receipts (ECDSA P-256).
-- Agent phones download the public keys while online and verify receipts offline.
CREATE TABLE signing_keys (
  kid         text PRIMARY KEY,
  public_pem  text NOT NULL,
  private_pem text,               -- NULL when the private key lives only in the RECEIPT_SIGNING_KEY env var
  active      boolean NOT NULL DEFAULT true,
  created_at  timestamptz NOT NULL DEFAULT now()
);

-- A payment made by scanning an agent's QR code.
--  cashout : customer pays amount + fee, agent gets amount + commission and hands over amount in cash
--  purchase: customer pays amount, merchant gets amount - merchant fee
CREATE TABLE payments (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reference     text NOT NULL UNIQUE,
  kind          text NOT NULL CHECK (kind IN ('cashout', 'purchase')),
  payer_id      uuid NOT NULL REFERENCES users(id),
  agent_id      uuid NOT NULL REFERENCES users(id),
  terminal_id   uuid NOT NULL REFERENCES terminals(id),
  nonce         text NOT NULL,
  amount        bigint NOT NULL CHECK (amount > 0),
  payer_fee     bigint NOT NULL CHECK (payer_fee >= 0),
  agent_credit  bigint NOT NULL CHECK (agent_credit > 0),
  receipt_token text NOT NULL,
  requested_at  timestamptz NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  -- Each QR the agent's phone shows can be paid exactly once.
  UNIQUE (agent_id, nonce)
);
CREATE INDEX payments_payer_idx ON payments(payer_id, created_at DESC);
CREATE INDEX payments_agent_idx ON payments(agent_id, created_at DESC);
