import { makeReference, hashSecret, randomToken } from '../lib/crypto.js';
import { badRequest, conflict, notFound, unprocessable } from '../lib/errors.js';
import { many, one, pool, tx } from '../db.js';
import { audit } from './audit.js';
import { lockActiveUser } from './guards.js';
import { postEntry, systemAccountId, userAccount } from './ledger.js';

const page = (limit?: number) => Math.min(Math.max(limit ?? 50, 1), 200);

export async function listUsers(opts: { role?: string; q?: string; limit?: number; offset?: number }) {
  return many(
    pool,
    `SELECT u.id, u.role, u.phone, u.full_name, u.email, u.kyc_tier, u.status, u.created_at,
            a.balance, a.account_number, ag.business_name, ag.state,
            (u.pin_locked_until > now()) AS pin_locked, (u.login_locked_until > now()) AS login_locked
       FROM users u
       LEFT JOIN accounts a ON a.owner_id = u.id AND a.type = 'wallet'
       LEFT JOIN agents ag ON ag.user_id = u.id
      WHERE ($1::text IS NULL OR u.role = $1)
        AND ($2::text IS NULL OR u.phone ILIKE '%' || $2 || '%' OR u.full_name ILIKE '%' || $2 || '%' OR ag.business_name ILIKE '%' || $2 || '%')
      ORDER BY u.created_at DESC LIMIT $3 OFFSET $4`,
    [opts.role ?? null, opts.q ?? null, page(opts.limit), opts.offset ?? 0],
  );
}

export async function getUser(id: string) {
  const u = await one(
    pool,
    `SELECT u.id, u.role, u.phone, u.full_name, u.email, u.kyc_tier, u.status, u.created_at,
            ag.business_name, ag.address, ag.state, ag.lga
       FROM users u LEFT JOIN agents ag ON ag.user_id = u.id WHERE u.id = $1`,
    [id],
  );
  if (!u) throw notFound('User not found');
  const accounts = await many(pool, 'SELECT id, type, balance, account_number FROM accounts WHERE owner_id = $1', [id]);
  const terminals = await many(pool, 'SELECT id, serial, model, status, last_seen_at FROM terminals WHERE agent_id = $1', [id]);
  return { ...u, accounts, terminals };
}

export async function updateUser(actorId: string, id: string, patch: { status?: string; kycTier?: number; unlock?: boolean }, ip?: string) {
  await tx(async (c) => {
    const u = await one(c, 'SELECT id, role FROM users WHERE id = $1 FOR UPDATE', [id]);
    if (!u) throw notFound('User not found');
    if (u.role === 'admin' && id === actorId && patch.status && patch.status !== 'active') {
      throw badRequest('SELF_LOCKOUT', 'You cannot deactivate your own admin account');
    }
    await c.query(
      `UPDATE users SET status = COALESCE($2, status), kyc_tier = COALESCE($3, kyc_tier),
         failed_pin_attempts = CASE WHEN $4 THEN 0 ELSE failed_pin_attempts END,
         pin_locked_until = CASE WHEN $4 THEN NULL ELSE pin_locked_until END,
         failed_login_attempts = CASE WHEN $4 THEN 0 ELSE failed_login_attempts END,
         login_locked_until = CASE WHEN $4 THEN NULL ELSE login_locked_until END,
         updated_at = now()
       WHERE id = $1`,
      [id, patch.status ?? null, patch.kycTier ?? null, !!patch.unlock],
    );
    if (patch.status && patch.status !== 'active') {
      await c.query('UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL', [id]);
    }
    await audit(c, actorId, 'admin.user_update', `user:${id}`, patch, ip);
  });
  return getUser(id);
}

export async function createTerminal(actorId: string, input: { serial: string; model?: string; agentId?: string }, ip?: string) {
  const secret = randomToken(24);
  const id = await tx(async (c) => {
    if (await one(c, 'SELECT 1 FROM terminals WHERE serial = $1', [input.serial])) throw conflict('SERIAL_TAKEN', 'Terminal serial already registered');
    if (input.agentId) await assertAgent(c, input.agentId);
    const t = await one(
      c,
      'INSERT INTO terminals (serial, model, agent_id, device_secret_hash) VALUES ($1, $2, $3, $4) RETURNING id',
      [input.serial, input.model ?? null, input.agentId ?? null, await hashSecret(secret)],
    );
    await audit(c, actorId, 'admin.terminal_create', `terminal:${t.id}`, { serial: input.serial, agentId: input.agentId }, ip);
    return t.id as string;
  });
  // The device secret is shown once; only its hash is stored.
  return { id, serial: input.serial, deviceSecret: secret };
}

async function assertAgent(q: any, agentId: string) {
  const a = await one(q, `SELECT 1 FROM users WHERE id = $1 AND role = 'agent'`, [agentId]);
  if (!a) throw unprocessable('NOT_AN_AGENT', 'Selected user is not an agent');
}

export async function updateTerminal(
  actorId: string,
  id: string,
  patch: { status?: 'active' | 'blocked'; agentId?: string | null; rotateSecret?: boolean },
  ip?: string,
) {
  let secret: string | undefined;
  await tx(async (c) => {
    const t = await one(c, 'SELECT * FROM terminals WHERE id = $1 FOR UPDATE', [id]);
    if (!t) throw notFound('Terminal not found');
    if (patch.agentId) await assertAgent(c, patch.agentId);
    if (patch.rotateSecret) secret = randomToken(24);
    await c.query(
      `UPDATE terminals SET status = COALESCE($2, status),
         agent_id = CASE WHEN $3 THEN $4::uuid ELSE agent_id END,
         device_secret_hash = COALESCE($5, device_secret_hash)
       WHERE id = $1`,
      [id, patch.status ?? null, patch.agentId !== undefined, patch.agentId ?? null, secret ? await hashSecret(secret) : null],
    );
    if (patch.status === 'blocked' || patch.agentId !== undefined || secret) {
      await c.query('UPDATE sessions SET revoked_at = now() WHERE terminal_id = $1 AND revoked_at IS NULL', [id]);
    }
    await audit(c, actorId, 'admin.terminal_update', `terminal:${id}`, { ...patch, rotateSecret: !!secret }, ip);
  });
  const t = await one(pool, 'SELECT id, serial, model, agent_id, status, last_seen_at, created_at FROM terminals WHERE id = $1', [id]);
  return secret ? { ...t, deviceSecret: secret } : t;
}

export async function listTerminals() {
  return many(
    pool,
    `SELECT t.id, t.serial, t.model, t.status, t.last_seen_at, t.created_at, t.agent_id, u.full_name AS agent_name, ag.business_name
       FROM terminals t LEFT JOIN users u ON u.id = t.agent_id LEFT JOIN agents ag ON ag.user_id = t.agent_id
      ORDER BY t.created_at DESC`,
  );
}

/** Manual ledger adjustment (e.g. agent float top-up paid in at the office, or correcting an error). */
export async function adjustWallet(actorId: string, userId: string, amount: number, reason: string, ip?: string) {
  if (!Number.isSafeInteger(amount) || amount === 0) throw badRequest('INVALID_AMOUNT', 'Amount must be a non-zero whole number of kobo');
  if (reason.trim().length < 5) throw badRequest('REASON_REQUIRED', 'Give a reason for the adjustment');
  return tx(async (c) => {
    await lockActiveUser(c, userId);
    const wallet = await userAccount(c, userId, 'wallet');
    const adj = await systemAccountId(c, 'ADJUSTMENTS');
    const reference = makeReference('ADJ');
    await postEntry(c, {
      kind: 'adjustment',
      reference,
      description: amount > 0 ? 'Wallet credit (adjustment)' : 'Wallet debit (adjustment)',
      metadata: { actorId, reason },
      legs: [
        { accountId: adj, amount: -amount },
        { accountId: wallet.id, amount, memo: reason },
      ],
    });
    await audit(c, actorId, 'admin.adjustment', `user:${userId}`, { amount, reason, reference }, ip);
    return { reference, balance: (await userAccount(c, userId, 'wallet')).balance };
  });
}

export async function listCashouts(opts: { status?: string; limit?: number; offset?: number }) {
  return many(
    pool,
    `SELECT r.id, r.reference, r.amount, r.fee, r.agent_commission, r.status, r.failed_attempts, r.expires_at, r.completed_at, r.created_at, r.cancel_reason,
            cu.full_name AS customer_name, cu.phone AS customer_phone, ag.business_name AS agent_name, t.serial AS terminal_serial
       FROM cashout_requests r
       JOIN users cu ON cu.id = r.customer_id
       LEFT JOIN agents ag ON ag.user_id = r.agent_id
       LEFT JOIN terminals t ON t.id = r.terminal_id
      WHERE ($1::text IS NULL OR r.status = $1)
      ORDER BY r.created_at DESC LIMIT $2 OFFSET $3`,
    [opts.status ?? null, page(opts.limit), opts.offset ?? 0],
  );
}

export async function listPayouts(opts: { status?: string; limit?: number; offset?: number }) {
  return many(
    pool,
    `SELECT p.id, p.reference, p.amount, p.fee, p.bank_code, p.account_number, p.account_name, p.status, p.session_id,
            p.failure_reason, p.attempts, p.created_at, p.updated_at, u.full_name AS user_name, u.phone AS user_phone, u.role AS user_role
       FROM payouts p JOIN users u ON u.id = p.user_id
      WHERE ($1::text IS NULL OR p.status = $1)
      ORDER BY p.created_at DESC LIMIT $2 OFFSET $3`,
    [opts.status ?? null, page(opts.limit), opts.offset ?? 0],
  );
}

export async function listInbound(opts: { status?: string; limit?: number; offset?: number }) {
  return many(
    pool,
    `SELECT i.id, i.provider, i.session_id, i.account_number, i.amount, i.sender_name, i.sender_bank, i.narration, i.status, i.flags, i.created_at,
            u.full_name AS user_name, u.phone AS user_phone
       FROM inbound_transfers i LEFT JOIN accounts a ON a.id = i.account_id LEFT JOIN users u ON u.id = a.owner_id
      WHERE ($1::text IS NULL OR i.status = $1)
      ORDER BY i.created_at DESC LIMIT $2 OFFSET $3`,
    [opts.status ?? null, page(opts.limit), opts.offset ?? 0],
  );
}

export async function listEntries(opts: { kind?: string; limit?: number; offset?: number }) {
  return many(
    pool,
    `SELECT e.id, e.kind, e.reference, e.description, e.created_at,
            json_agg(json_build_object('account', COALESCE(a.code, a.type || ':' || u.phone), 'amount', p.amount) ORDER BY p.id) AS postings
       FROM journal_entries e
       JOIN postings p ON p.entry_id = e.id
       JOIN accounts a ON a.id = p.account_id
       LEFT JOIN users u ON u.id = a.owner_id
      WHERE ($1::text IS NULL OR e.kind = $1)
      GROUP BY e.id ORDER BY e.created_at DESC LIMIT $2 OFFSET $3`,
    [opts.kind ?? null, page(opts.limit), opts.offset ?? 0],
  );
}

export async function listAudit(opts: { limit?: number; offset?: number }) {
  return many(
    pool,
    `SELECT l.id, l.action, l.target, l.ip, l.data, l.created_at, u.full_name AS actor_name, u.role AS actor_role
       FROM audit_logs l LEFT JOIN users u ON u.id = l.actor_id
      ORDER BY l.id DESC LIMIT $1 OFFSET $2`,
    [page(opts.limit), opts.offset ?? 0],
  );
}

export async function stats() {
  const day = `(date_trunc('day', now() AT TIME ZONE 'Africa/Lagos') AT TIME ZONE 'Africa/Lagos')`;
  const r = await one(
    pool,
    `SELECT
       (SELECT COUNT(*) FROM users WHERE role = 'customer')::int AS customers,
       (SELECT COUNT(*) FROM users WHERE role = 'agent')::int AS agents,
       (SELECT COUNT(*) FROM terminals WHERE status = 'active')::int AS active_terminals,
       (SELECT COALESCE(SUM(balance),0) FROM accounts a JOIN users u ON u.id = a.owner_id WHERE a.type = 'wallet' AND u.role = 'customer') AS customer_balances,
       (SELECT COALESCE(SUM(balance),0) FROM accounts a JOIN users u ON u.id = a.owner_id WHERE a.type = 'wallet' AND u.role = 'agent') AS agent_float,
       (SELECT COALESCE(SUM(balance),0) FROM accounts WHERE type = 'hold') AS on_hold,
       (SELECT balance FROM accounts WHERE code = 'FEE_INCOME') AS fee_income,
       (SELECT -balance FROM accounts WHERE code = 'SETTLEMENT') AS settlement_expected,
       (SELECT COUNT(*) FROM cashout_requests WHERE status = 'completed' AND completed_at >= ${day})::int AS cashouts_today,
       (SELECT COALESCE(SUM(amount),0) FROM cashout_requests WHERE status = 'completed' AND completed_at >= ${day}) AS cashout_volume_today,
       (SELECT COUNT(*) FROM cashins WHERE created_at >= ${day})::int AS cashins_today,
       (SELECT COALESCE(SUM(amount),0) FROM cashins WHERE created_at >= ${day}) AS cashin_volume_today,
       (SELECT COALESCE(SUM(amount),0) FROM payouts WHERE status = 'successful' AND created_at >= ${day}) AS payout_volume_today,
       (SELECT COUNT(*) FROM payouts WHERE status IN ('pending','processing'))::int AS payouts_open,
       (SELECT COUNT(*) FROM inbound_transfers WHERE status = 'unmatched')::int AS inbound_unmatched`,
  );
  const series = await many(
    pool,
    `SELECT to_char(d, 'YYYY-MM-DD') AS day,
            COALESCE((SELECT SUM(amount) FROM cashout_requests WHERE status = 'completed'
                       AND (completed_at AT TIME ZONE 'Africa/Lagos')::date = d), 0) AS cashout,
            COALESCE((SELECT SUM(amount) FROM cashins WHERE (created_at AT TIME ZONE 'Africa/Lagos')::date = d), 0) AS cashin
       FROM generate_series((now() AT TIME ZONE 'Africa/Lagos')::date - 13, (now() AT TIME ZONE 'Africa/Lagos')::date, interval '1 day') AS d
      ORDER BY d`,
  );
  return { ...r, series: series.map((s) => ({ day: s.day, cashout: Number(s.cashout), cashin: Number(s.cashin) })) };
}

/**
 * Ledger integrity checks. All three must be zero/empty in a healthy system.
 * Also returns the settlement balance the bank statement should show.
 */
export async function reconciliation() {
  const total = await one(pool, 'SELECT COALESCE(SUM(balance),0) AS total FROM accounts');
  const drift = await many(
    pool,
    `SELECT a.id, COALESCE(a.code, a.type) AS account, a.balance, COALESCE(SUM(p.amount),0) AS posted
       FROM accounts a LEFT JOIN postings p ON p.account_id = a.id
      GROUP BY a.id HAVING a.balance <> COALESCE(SUM(p.amount),0)`,
  );
  const unbalanced = await many(pool, 'SELECT entry_id, SUM(amount) AS total FROM postings GROUP BY entry_id HAVING SUM(amount) <> 0');
  const settlement = await one(pool, `SELECT -balance AS expected FROM accounts WHERE code = 'SETTLEMENT'`);
  return {
    healthy: Number(total.total) === 0 && drift.length === 0 && unbalanced.length === 0,
    sumOfAllBalances: Number(total.total),
    accountsWithDrift: drift,
    unbalancedEntries: unbalanced,
    expectedSettlementBalance: Number(settlement.expected),
    checkedAt: new Date(),
  };
}
