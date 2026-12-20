import { randomUUID } from 'node:crypto';
import { hmac, makeReference, randomDigits, safeEqualHex } from '../lib/crypto.js';
import { AppError, conflict, notFound, unprocessable } from '../lib/errors.js';
import { maskName, maskPhone, naira, normalizePhone } from '../lib/format.js';
import { many, one, pool, tx, type Client } from '../db.js';
import { audit } from './audit.js';
import { checkDailyLimit, hitRateLimit, lockActiveUser, verifyPin } from './guards.js';
import { postEntry, systemAccountId, userAccount } from './ledger.js';
import { cashoutFee, getSettings } from './settings.js';

const QR_PREFIX = 'POSCO1';
const codeHash = (requestId: string, code: string) => hmac(`cashout:${requestId}:${code}`);

/** Customer creates a withdrawal code. Amount + fee is moved to hold immediately. */
export async function createCashout(customerId: string, amount: number, pin: string) {
  const s = await getSettings(pool);
  if (amount < s.cashout.minAmount || amount > s.cashout.maxAmount) {
    throw unprocessable('AMOUNT_OUT_OF_RANGE', `Amount must be between ${naira(s.cashout.minAmount)} and ${naira(s.cashout.maxAmount)}`);
  }
  await verifyPin(pool, customerId, pin);
  const { fee, agentCommission } = cashoutFee(s, amount);
  const code = randomDigits(6);

  const result = await tx(async (c) => {
    const user = await lockActiveUser(c, customerId);
    if (user.role !== 'customer') throw new AppError(403, 'FORBIDDEN', 'Only customers can create cash-out codes');
    await checkDailyLimit(c, user, amount + fee);

    const reference = makeReference('CO');
    const id = randomUUID();
    const req = await one(
      c,
      `INSERT INTO cashout_requests (id, reference, customer_id, amount, fee, agent_commission, code_hash, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, now() + make_interval(mins => $8))
       RETURNING id, reference, expires_at`,
      [id, reference, customerId, amount, fee, agentCommission, codeHash(id, code), s.cashout.codeTtlMinutes],
    );

    const wallet = await userAccount(c, customerId, 'wallet');
    const hold = await userAccount(c, customerId, 'hold');
    await postEntry(c, {
      kind: 'cashout_hold',
      reference: `${reference}:hold`,
      description: `Cash-out code created`,
      metadata: { cashoutId: req.id, amount, fee },
      legs: [
        { accountId: wallet.id, amount: -(amount + fee), memo: 'Cash-out (on hold)' },
        { accountId: hold.id, amount: amount + fee },
      ],
    });
    await audit(c, customerId, 'cashout.create', `cashout:${req.id}`, { amount, fee });
    return req;
  });

  return {
    id: result.id as string,
    reference: result.reference as string,
    code,
    qr: `${QR_PREFIX}:${result.id}:${code}`,
    amount,
    fee,
    total: amount + fee,
    expiresAt: result.expires_at as Date,
  };
}

/** Release the held funds back to the customer's wallet. Caller holds the request row lock. */
async function releaseHold(c: Client, req: any, status: 'expired' | 'cancelled', reason: string) {
  const wallet = await userAccount(c, req.customer_id, 'wallet');
  const hold = await userAccount(c, req.customer_id, 'hold');
  await postEntry(c, {
    kind: 'cashout_release',
    reference: `${req.reference}:release`,
    description: `Cash-out ${status}: funds returned`,
    metadata: { cashoutId: req.id, reason },
    legs: [
      { accountId: hold.id, amount: -(req.amount + req.fee) },
      { accountId: wallet.id, amount: req.amount + req.fee, memo: `Cash-out ${status} (refund)` },
    ],
  });
  await c.query(`UPDATE cashout_requests SET status = $2, cancel_reason = $3 WHERE id = $1`, [req.id, status, reason]);
}

export async function cancelCashout(customerId: string, id: string) {
  return tx(async (c) => {
    const req = await one(c, 'SELECT * FROM cashout_requests WHERE id = $1 AND customer_id = $2 FOR UPDATE', [id, customerId]);
    if (!req) throw notFound('Cash-out not found');
    if (req.status !== 'pending') throw conflict('NOT_PENDING', `Cash-out is already ${req.status}`);
    await releaseHold(c, req, 'cancelled', 'Cancelled by customer');
    await audit(c, customerId, 'cashout.cancel', `cashout:${id}`);
    return { id, status: 'cancelled' };
  });
}

/** Worker: expire codes past their TTL and return funds. */
export async function expireCashouts(limit = 100): Promise<number> {
  return tx(async (c) => {
    const rows = await many(
      c,
      `SELECT * FROM cashout_requests WHERE status = 'pending' AND expires_at <= now()
       ORDER BY expires_at LIMIT $1 FOR UPDATE SKIP LOCKED`,
      [limit],
    );
    for (const r of rows) await releaseHold(c, r, 'expired', 'Code expired');
    return rows.length;
  });
}

export function parseQr(qr: string): { id: string; code: string } | null {
  const m = /^POSCO1:([0-9a-f-]{36}):(\d{6})$/i.exec(qr.trim());
  return m ? { id: m[1]!.toLowerCase(), code: m[2]! } : null;
}

type Lookup = { qr: string } | { phone: string; code: string };

class CodeMismatch extends Error {
  constructor(public pendingIds: string[]) {
    super('code mismatch');
  }
}

/**
 * Find the request matching what the agent entered. Throws CodeMismatch (with
 * the customer's pending request ids) when nothing matches.
 */
async function findByCredentials(c: Client, terminalId: string, input: Lookup, forUpdate: boolean) {
  await hitRateLimit(pool, `cashout-lookup:terminal:${terminalId}`, 20, 10 * 60);
  let candidates: any[];
  let code: string;
  if ('qr' in input) {
    const parsed = parseQr(input.qr);
    if (!parsed) throw unprocessable('INVALID_QR', 'This QR code is not a valid cash-out code');
    code = parsed.code;
    candidates = await many(c, `SELECT * FROM cashout_requests WHERE id = $1 ${forUpdate ? 'FOR UPDATE' : ''}`, [parsed.id]);
  } else {
    code = input.code;
    candidates = await many(
      c,
      `SELECT r.* FROM cashout_requests r JOIN users u ON u.id = r.customer_id
        WHERE u.phone = $1 AND r.status = 'pending' AND r.expires_at > now()
        ORDER BY r.id ${forUpdate ? 'FOR UPDATE OF r' : ''}`,
      [normalizePhone(input.phone)],
    );
  }
  const match = candidates.find((r) => safeEqualHex(r.code_hash, codeHash(r.id, code)));
  if (match) return match;
  throw new CodeMismatch(candidates.filter((r) => r.status === 'pending').map((r) => r.id));
}

/**
 * Run fn in a transaction. On a wrong code, after that transaction has rolled
 * back (releasing its locks), count the miss against each of the customer's
 * pending requests and cancel those that reach the limit. Together with the
 * per-terminal rate limit this stops codes being brute-forced.
 */
async function withMissTracking<T>(agentId: string, terminalId: string, fn: (c: Client) => Promise<T>): Promise<T> {
  try {
    return await tx(fn);
  } catch (err) {
    if (!(err instanceof CodeMismatch)) throw err;
    const s = await getSettings(pool);
    for (const id of err.pendingIds) {
      await tx(async (c) => {
        const r = await one(c, `SELECT * FROM cashout_requests WHERE id = $1 AND status = 'pending' FOR UPDATE`, [id]);
        if (!r) return;
        const attempts = r.failed_attempts + 1;
        await c.query('UPDATE cashout_requests SET failed_attempts = $2 WHERE id = $1', [id, attempts]);
        if (attempts >= s.cashout.maxCodeAttempts) await releaseHold(c, r, 'cancelled', 'Too many wrong code attempts');
      });
    }
    await audit(pool, agentId, 'cashout.code_mismatch', `terminal:${terminalId}`, { pending: err.pendingIds.length });
    throw unprocessable('INVALID_CODE', 'Code is incorrect or has expired');
  }
}

function assertUsable(req: any) {
  if (req.status === 'completed') throw conflict('ALREADY_PAID', 'This code has already been paid out');
  if (req.status !== 'pending') throw conflict('NOT_PENDING', `This code was ${req.status}`);
  if (new Date(req.expires_at) <= new Date()) throw conflict('EXPIRED', 'This code has expired');
}

/** Agent step 1: verify the code and show the amount + customer before handing out cash. */
export async function lookupCashout(agentId: string, terminalId: string, input: Lookup) {
  return withMissTracking(agentId, terminalId, async (c) => {
    const req = await findByCredentials(c, terminalId, input, false);
    assertUsable(req);
    const cust = await one(c, 'SELECT full_name, phone FROM users WHERE id = $1', [req.customer_id]);
    return {
      id: req.id as string,
      reference: req.reference as string,
      amount: req.amount as number,
      agentCommission: req.agent_commission as number,
      customerName: maskName(cust.full_name),
      customerPhone: maskPhone(cust.phone),
      expiresAt: req.expires_at as Date,
    };
  });
}

/**
 * Agent step 2: confirm payout. Moves held funds to the agent's float (plus
 * commission). Idempotent for the same terminal: if the terminal lost the
 * response and retries, it gets the same receipt back instead of an error.
 */
export async function completeCashout(agentId: string, terminalId: string, id: string, code: string) {
  if (!/^[0-9a-f-]{36}$/i.test(id) || !/^\d{6}$/.test(code)) throw unprocessable('INVALID_CODE', 'Code is incorrect or has expired');
  return withMissTracking(agentId, terminalId, async (c) => {
    const req = await findByCredentials(c, terminalId, { qr: `${QR_PREFIX}:${id}:${code}` }, true);
    if (req.status === 'completed' && req.terminal_id === terminalId) return receipt(c, req.id);
    assertUsable(req);
    await lockActiveUser(c, agentId);

    const hold = await userAccount(c, req.customer_id, 'hold');
    const agentWallet = await userAccount(c, agentId, 'wallet');
    const feeIncome = await systemAccountId(c, 'FEE_INCOME');
    const platformFee = req.fee - req.agent_commission;
    const legs = [
      { accountId: hold.id, amount: -(req.amount + req.fee) },
      { accountId: agentWallet.id, amount: req.amount, memo: 'Cash-out paid' },
    ];
    if (req.agent_commission > 0) legs.push({ accountId: agentWallet.id, amount: req.agent_commission, memo: 'Cash-out commission' });
    if (platformFee > 0) legs.push({ accountId: feeIncome, amount: platformFee });
    await postEntry(c, {
      kind: 'cashout_complete',
      reference: `${req.reference}:complete`,
      description: 'Cash-out paid by agent',
      metadata: { cashoutId: req.id, agentId, terminalId },
      legs,
    });
    await c.query(
      `UPDATE cashout_requests SET status = 'completed', agent_id = $2, terminal_id = $3, completed_at = now() WHERE id = $1`,
      [req.id, agentId, terminalId],
    );
    await audit(c, agentId, 'cashout.complete', `cashout:${req.id}`, { amount: req.amount, terminalId });
    return receipt(c, req.id);
  });
}

async function receipt(c: Client, id: string) {
  const r = await one(
    c,
    `SELECT r.*, cu.full_name AS customer_name, cu.phone AS customer_phone,
            a.business_name, au.full_name AS agent_name, t.serial
       FROM cashout_requests r
       JOIN users cu ON cu.id = r.customer_id
       LEFT JOIN agents a ON a.user_id = r.agent_id
       LEFT JOIN users au ON au.id = r.agent_id
       LEFT JOIN terminals t ON t.id = r.terminal_id
      WHERE r.id = $1`,
    [id],
  );
  return {
    type: 'CASH_OUT' as const,
    id: r.id,
    reference: r.reference,
    status: r.status,
    amount: r.amount,
    agentCommission: r.agent_commission,
    customerName: maskName(r.customer_name),
    customerPhone: maskPhone(r.customer_phone),
    agentName: r.business_name ?? r.agent_name,
    terminalSerial: r.serial,
    completedAt: r.completed_at,
  };
}

export async function getCashoutForCustomer(customerId: string, id: string) {
  const r = await one(
    pool,
    `SELECT id, reference, amount, fee, status, expires_at, completed_at, cancel_reason, created_at
       FROM cashout_requests WHERE id = $1 AND customer_id = $2`,
    [id, customerId],
  );
  if (!r) throw notFound('Cash-out not found');
  return r;
}
