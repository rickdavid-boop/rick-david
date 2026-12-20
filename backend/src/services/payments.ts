import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { makeReference } from '../lib/crypto.js';
import { AppError, conflict, notFound, unprocessable } from '../lib/errors.js';
import { maskName, naira } from '../lib/format.js';
import { many, one, pool, tx, type Client } from '../db.js';
import { audit } from './audit.js';
import { checkDailyLimit, lockActiveUser, verifyPin } from './guards.js';
import { postEntry, systemAccountId, userAccount, type Leg } from './ledger.js';
import { cashoutFee, getSettings, purchaseFee, type Settings } from './settings.js';
import { signReceipt } from './signing.js';

/**
 * QR shown on the agent's phone (made offline):
 *   POSPAY1:<base64url JSON {v:1, a:agentId, t:terminalSerial, k:'C'|'P', m:amountKobo, n:nonce, ts:unixSeconds}>
 * k = C (cash withdrawal) or P (purchase of goods/services).
 */
export const REQUEST_PREFIX = 'POSPAY1:';

const requestSchema = z.object({
  v: z.literal(1),
  a: z.string().uuid(),
  t: z.string().min(1).max(64),
  k: z.enum(['C', 'P']),
  m: z.number().int().positive(),
  n: z.string().regex(/^[A-Za-z0-9_-]{16,64}$/),
  ts: z.number().int().positive(),
});
export type PaymentRequest = z.infer<typeof requestSchema>;

export function parseRequestQr(qr: string): PaymentRequest {
  const t = qr.trim();
  if (!t.startsWith(REQUEST_PREFIX)) throw unprocessable('INVALID_QR', 'This is not a payment QR code');
  try {
    return requestSchema.parse(JSON.parse(Buffer.from(t.slice(REQUEST_PREFIX.length), 'base64url').toString('utf8')));
  } catch {
    throw unprocessable('INVALID_QR', 'This payment QR code is damaged or not supported');
  }
}

function quote(s: Settings, r: PaymentRequest) {
  if (r.k === 'C') {
    if (r.m < s.cashout.minAmount || r.m > s.cashout.maxAmount) {
      throw unprocessable('AMOUNT_OUT_OF_RANGE', `Cash withdrawal must be between ${naira(s.cashout.minAmount)} and ${naira(s.cashout.maxAmount)}`);
    }
    const { fee, agentCommission } = cashoutFee(s, r.m);
    return { kind: 'cashout' as const, payerFee: fee, payerTotal: r.m + fee, agentCredit: r.m + agentCommission, platformFee: fee - agentCommission };
  }
  if (r.m < s.purchase.minAmount || r.m > s.purchase.maxAmount) {
    throw unprocessable('AMOUNT_OUT_OF_RANGE', `Payment must be between ${naira(s.purchase.minAmount)} and ${naira(s.purchase.maxAmount)}`);
  }
  const fee = purchaseFee(s, r.m);
  return { kind: 'purchase' as const, payerFee: 0, payerTotal: r.m, agentCredit: r.m - fee, platformFee: fee };
}

/** Check the QR belongs to an active agent on an active terminal assigned to them, and is still fresh. */
async function resolvePayee(q: Client | typeof pool, r: PaymentRequest, s: Settings) {
  const now = Math.floor(Date.now() / 1000);
  // Agent phones may be offline for long periods, so allow some clock drift either way.
  if (r.ts > now + 10 * 60) throw unprocessable('QR_CLOCK', "The agent's phone clock is wrong. Ask them to fix the date and time.");
  if (r.ts < now - s.paymentRequestTtlMinutes * 60) throw unprocessable('QR_EXPIRED', 'This QR code has expired. Ask the agent for a new one.');
  const payee = await one(
    q,
    `SELECT u.id, u.status, u.role, ag.business_name, u.full_name, t.id AS terminal_id, t.status AS terminal_status
       FROM users u JOIN agents ag ON ag.user_id = u.id
       JOIN terminals t ON t.serial = $2 AND t.agent_id = u.id
      WHERE u.id = $1`,
    [r.a, r.t],
  );
  if (!payee || payee.role !== 'agent') throw unprocessable('UNKNOWN_PAYEE', 'This QR code does not belong to a registered agent');
  if (payee.status !== 'active' || payee.terminal_status !== 'active') throw unprocessable('PAYEE_INACTIVE', 'This agent cannot receive payments right now');
  return payee;
}

/** What the customer sees before entering their PIN. */
export async function previewPayment(payerId: string, qr: string) {
  const r = parseRequestQr(qr);
  const s = await getSettings(pool);
  const payee = await resolvePayee(pool, r, s);
  if (payee.id === payerId) throw unprocessable('SELF_PAYMENT', 'You cannot pay yourself');
  const q = quote(s, r);
  const already = await one(pool, 'SELECT id FROM payments WHERE agent_id = $1 AND nonce = $2', [r.a, r.n]);
  if (already) throw conflict('ALREADY_PAID', 'This QR code has already been paid');
  return {
    kind: q.kind,
    payee: payee.business_name ?? payee.full_name,
    terminal: r.t,
    amount: r.m,
    fee: q.payerFee,
    total: q.payerTotal,
  };
}

/**
 * Pay an agent's QR from the customer's wallet. The money reaches the agent's
 * wallet in the same database transaction; the signed receipt only tells the
 * (possibly offline) agent phone that it happened.
 */
export async function payQr(payerId: string, qr: string, pin: string) {
  const r = parseRequestQr(qr);
  const s = await getSettings(pool);
  await verifyPin(pool, payerId, pin);

  return tx(async (c) => {
    const payee = await resolvePayee(c, r, s);
    if (payee.id === payerId) throw unprocessable('SELF_PAYMENT', 'You cannot pay yourself');

    // Lock both users in id order (same order everywhere avoids deadlocks).
    const [first, second] = [payerId, payee.id as string].sort();
    const u1 = await lockActiveUser(c, first!);
    const u2 = await lockActiveUser(c, second!);
    const payer = u1.id === payerId ? u1 : u2;
    if (payer.role !== 'customer') throw new AppError(403, 'FORBIDDEN', 'Only customer wallets can pay by QR');

    const existing = await one(c, 'SELECT * FROM payments WHERE agent_id = $1 AND nonce = $2', [r.a, r.n]);
    if (existing) {
      if (existing.payer_id === payerId) return receiptView(existing); // the customer's app retried: same receipt
      throw conflict('ALREADY_PAID', 'This QR code has already been paid');
    }

    const q = quote(s, r);
    await checkDailyLimit(c, payer, q.payerTotal);

    const id = randomUUID();
    const reference = makeReference(q.kind === 'cashout' ? 'QC' : 'QP');
    const payerWallet = await userAccount(c, payerId, 'wallet');
    const agentWallet = await userAccount(c, payee.id, 'wallet');
    const legs: Leg[] = [
      { accountId: payerWallet.id, amount: -q.payerTotal, memo: `${q.kind === 'cashout' ? 'Cash withdrawal at' : 'Payment to'} ${payee.business_name}` },
      { accountId: agentWallet.id, amount: q.agentCredit, memo: `${q.kind === 'cashout' ? 'Cash withdrawal by' : 'Payment from'} ${maskName(payer.full_name)}` },
    ];
    if (q.platformFee > 0) legs.push({ accountId: await systemAccountId(c, 'FEE_INCOME'), amount: q.platformFee });
    await postEntry(c, {
      kind: q.kind === 'cashout' ? 'qr_cashout' : 'qr_purchase',
      reference,
      description: q.kind === 'cashout' ? 'Cash withdrawal (QR)' : 'Payment to merchant (QR)',
      metadata: { paymentId: id, agentId: payee.id, terminal: r.t, nonce: r.n },
      legs,
    });

    const paidAt = Math.floor(Date.now() / 1000);
    const token = await signReceipt({
      v: 1,
      id,
      ref: reference,
      a: payee.id,
      t: r.t,
      k: r.k,
      m: r.m, // cash to hand over / value of goods
      c: q.agentCredit, // what the agent's wallet received
      n: r.n,
      p: maskName(payer.full_name),
      ts: paidAt,
    });
    const row = await one(
      c,
      `INSERT INTO payments (id, reference, kind, payer_id, agent_id, terminal_id, nonce, amount, payer_fee, agent_credit, receipt_token, requested_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, to_timestamp($12)) RETURNING *`,
      [id, reference, q.kind, payerId, payee.id, payee.terminal_id, r.n, r.m, q.payerFee, q.agentCredit, token, r.ts],
    );
    await audit(c, payerId, 'payment.qr', `payment:${id}`, { kind: q.kind, amount: r.m, agentId: payee.id });
    return receiptView({ ...row, payee_name: payee.business_name });
  });
}

function receiptView(p: any) {
  return {
    id: p.id as string,
    reference: p.reference as string,
    kind: p.kind as 'cashout' | 'purchase',
    amount: p.amount as number,
    fee: p.payer_fee as number,
    total: (p.amount + p.payer_fee) as number,
    payee: p.payee_name as string | undefined,
    receiptToken: p.receipt_token as string,
    createdAt: p.created_at as Date,
  };
}

export async function customerPayments(payerId: string, limit = 50) {
  const rows = await many(
    pool,
    `SELECT p.*, ag.business_name AS payee_name FROM payments p JOIN agents ag ON ag.user_id = p.agent_id
      WHERE p.payer_id = $1 ORDER BY p.created_at DESC LIMIT $2`,
    [payerId, Math.min(limit, 200)],
  );
  return rows.map(receiptView);
}

export async function customerPayment(payerId: string, id: string) {
  const p = await one(
    pool,
    `SELECT p.*, ag.business_name AS payee_name FROM payments p JOIN agents ag ON ag.user_id = p.agent_id WHERE p.id = $1 AND p.payer_id = $2`,
    [id, payerId],
  );
  if (!p) throw notFound('Payment not found');
  return receiptView(p);
}

/** For the agent phone to catch up when it is online: every payment it received. */
export async function agentPayments(agentId: string, sinceIso?: string) {
  return many(
    pool,
    `SELECT p.id, p.reference, p.kind, p.amount, p.agent_credit, p.nonce, p.created_at, t.serial AS terminal
       FROM payments p JOIN terminals t ON t.id = p.terminal_id
      WHERE p.agent_id = $1 AND ($2::timestamptz IS NULL OR p.created_at > $2)
      ORDER BY p.created_at DESC LIMIT 500`,
    [agentId, sinceIso ?? null],
  );
}

export async function adminPayments(opts: { limit?: number; offset?: number }) {
  return many(
    pool,
    `SELECT p.id, p.reference, p.kind, p.amount, p.payer_fee, p.agent_credit, p.created_at,
            u.full_name AS payer_name, u.phone AS payer_phone, ag.business_name AS agent_name, t.serial AS terminal_serial
       FROM payments p JOIN users u ON u.id = p.payer_id JOIN agents ag ON ag.user_id = p.agent_id JOIN terminals t ON t.id = p.terminal_id
      ORDER BY p.created_at DESC LIMIT $1 OFFSET $2`,
    [Math.min(Math.max(opts.limit ?? 50, 1), 200), opts.offset ?? 0],
  );
}
