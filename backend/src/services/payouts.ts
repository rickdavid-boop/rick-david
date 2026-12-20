import { makeReference } from '../lib/crypto.js';
import { unprocessable } from '../lib/errors.js';
import { naira } from '../lib/format.js';
import { many, one, pool, tx } from '../db.js';
import { provider } from '../providers/index.js';
import type { TransferResult } from '../providers/types.js';
import { audit } from './audit.js';
import { checkDailyLimit, lockActiveUser, verifyPin } from './guards.js';
import { postEntry, systemAccountId, userAccount } from './ledger.js';
import { getSettings, payoutFee } from './settings.js';

export interface PayoutInput {
  amount: number;
  bankCode: string;
  accountNumber: string;
  nameEnquiryRef?: string | null;
  narration?: string;
  pin: string;
}

export async function quotePayout(amount: number) {
  const s = await getSettings(pool);
  return { amount, fee: payoutFee(s, amount), total: amount + payoutFee(s, amount) };
}

/**
 * Send money from a wallet to any Nigerian bank account.
 * 1. Hold amount + fee and record the payout (committed before calling the switch).
 * 2. Call the switch.
 * 3. Settle on success, refund on a definitive failure, or leave it 'processing'
 *    for the worker to re-query when the outcome is unknown.
 */
export async function createPayout(userId: string, input: PayoutInput) {
  const s = await getSettings(pool);
  const { amount } = input;
  if (amount < s.payout.minAmount || amount > s.payout.maxAmount) {
    throw unprocessable('AMOUNT_OUT_OF_RANGE', `Amount must be between ${naira(s.payout.minAmount)} and ${naira(s.payout.maxAmount)}`);
  }
  await verifyPin(pool, userId, input.pin);
  // Always re-verify the beneficiary name server-side; never trust a name sent by the client.
  const ne = await provider().nameEnquiry(input.bankCode, input.accountNumber);
  const fee = payoutFee(s, amount);

  const payout = await tx(async (c) => {
    const user = await lockActiveUser(c, userId);
    await checkDailyLimit(c, user, amount + fee);
    const reference = makeReference('TR');
    const p = await one(
      c,
      `INSERT INTO payouts (reference, user_id, amount, fee, bank_code, account_number, account_name, narration, name_enquiry_ref)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING *`,
      [reference, userId, amount, fee, input.bankCode, input.accountNumber, ne.accountName, input.narration ?? null, ne.nameEnquiryRef ?? input.nameEnquiryRef ?? null],
    );
    const wallet = await userAccount(c, userId, 'wallet');
    const hold = await userAccount(c, userId, 'hold');
    await postEntry(c, {
      kind: 'payout_hold',
      reference: `${reference}:hold`,
      description: `Transfer to ${ne.accountName}`,
      metadata: { payoutId: p.id, bankCode: input.bankCode, accountNumber: input.accountNumber },
      legs: [
        { accountId: wallet.id, amount: -(amount + fee), memo: `Transfer to ${ne.accountName} (${input.accountNumber})` },
        { accountId: hold.id, amount: amount + fee },
      ],
    });
    await audit(c, userId, 'payout.create', `payout:${p.id}`, { amount, fee, bankCode: input.bankCode });
    return { ...p, sender_name: user.full_name };
  });

  let result: TransferResult;
  try {
    await pool.query('UPDATE payouts SET attempts = attempts + 1, status = $2, updated_at = now() WHERE id = $1', [payout.id, 'processing']);
    result = await provider().transfer({
      reference: payout.reference,
      amount,
      bankCode: payout.bank_code,
      accountNumber: payout.account_number,
      accountName: payout.account_name,
      narration: payout.narration ?? `Transfer from ${payout.sender_name}`,
      nameEnquiryRef: payout.name_enquiry_ref,
      senderName: payout.sender_name,
    });
  } catch (err) {
    result = { status: 'pending', message: (err as Error).message };
  }
  await applyPayoutResult(payout.id, result);
  return getPayout(userId, payout.id);
}

/** Apply a switch outcome. Safe to call repeatedly: only acts on open payouts. */
export async function applyPayoutResult(payoutId: string, result: TransferResult) {
  await tx(async (c) => {
    const p = await one(c, `SELECT * FROM payouts WHERE id = $1 FOR UPDATE`, [payoutId]);
    if (!p || (p.status !== 'pending' && p.status !== 'processing')) return;
    const hold = await userAccount(c, p.user_id, 'hold');

    if (result.status === 'successful') {
      const settlement = await systemAccountId(c, 'SETTLEMENT');
      const feeIncome = await systemAccountId(c, 'FEE_INCOME');
      const legs = [
        { accountId: hold.id, amount: -(p.amount + p.fee) },
        { accountId: settlement, amount: p.amount },
      ];
      if (p.fee > 0) legs.push({ accountId: feeIncome, amount: p.fee });
      await postEntry(c, { kind: 'payout_settle', reference: `${p.reference}:settle`, description: 'Transfer completed', metadata: { payoutId: p.id }, legs });
      await c.query(
        `UPDATE payouts SET status = 'successful', session_id = COALESCE($2, session_id), provider_reference = COALESCE($3, provider_reference), updated_at = now() WHERE id = $1`,
        [p.id, result.sessionId ?? null, result.providerReference ?? null],
      );
    } else if (result.status === 'failed' || (result.status === 'not_found' && p.status === 'pending')) {
      // not_found is only final if we never got as far as sending it (status still 'pending').
      const wallet = await userAccount(c, p.user_id, 'wallet');
      await postEntry(c, {
        kind: 'payout_reversal',
        reference: `${p.reference}:reversal`,
        description: 'Transfer failed: funds returned',
        metadata: { payoutId: p.id, reason: result.message },
        legs: [
          { accountId: hold.id, amount: -(p.amount + p.fee) },
          { accountId: wallet.id, amount: p.amount + p.fee, memo: `Reversal: transfer to ${p.account_name}` },
        ],
      });
      await c.query(`UPDATE payouts SET status = 'failed', failure_reason = $2, updated_at = now() WHERE id = $1`, [p.id, result.message ?? 'Transfer failed']);
    } else {
      // Unknown: keep funds on hold and check again with backoff (1, 2, 4 ... max 60 min).
      await c.query(
        `UPDATE payouts SET status = 'processing', session_id = COALESCE($2, session_id),
           next_check_at = now() + make_interval(mins => LEAST(60, power(2, LEAST(attempts, 6))::int)), updated_at = now()
         WHERE id = $1`,
        [p.id, result.sessionId ?? null],
      );
    }
  });
}

/** Worker: re-query transfers whose outcome is not known yet. */
export async function requeryOpenPayouts(limit = 50): Promise<number> {
  const due = await many(
    pool,
    `SELECT id, reference, status FROM payouts
      WHERE status IN ('pending', 'processing') AND next_check_at <= now()
        AND (status = 'processing' OR created_at < now() - interval '2 minutes')
      ORDER BY next_check_at LIMIT $1`,
    [limit],
  );
  for (const p of due) await requeryPayout(p.id);
  return due.length;
}

export async function requeryPayout(id: string) {
  const p = await one(pool, 'SELECT reference FROM payouts WHERE id = $1', [id]);
  if (!p) return;
  await pool.query('UPDATE payouts SET attempts = attempts + 1 WHERE id = $1', [id]);
  const result = await provider().transferStatus(p.reference);
  await applyPayoutResult(id, result);
}

export async function getPayout(userId: string, id: string) {
  return one(
    pool,
    `SELECT id, reference, amount, fee, bank_code, account_number, account_name, narration, status, session_id, failure_reason, created_at, updated_at
       FROM payouts WHERE id = $1 AND user_id = $2`,
    [id, userId],
  );
}
