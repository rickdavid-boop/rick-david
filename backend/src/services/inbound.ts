import { one, tx } from '../db.js';
import type { InboundCredit } from '../providers/types.js';
import { audit } from './audit.js';
import { maxBalanceFor } from './guards.js';
import { postEntry, systemAccountId } from './ledger.js';

/**
 * Credit a wallet for a bank transfer received on its virtual account.
 * Idempotent on (provider, sessionId): providers retry webhooks.
 */
export async function processInboundCredit(providerName: string, credit: InboundCredit, raw: unknown) {
  return tx(async (c) => {
    const existing = await one(c, 'SELECT id, status FROM inbound_transfers WHERE provider = $1 AND session_id = $2', [providerName, credit.sessionId]);
    if (existing) return { id: existing.id, status: existing.status, duplicate: true };

    const account = await one(
      c,
      `SELECT a.id, a.balance, u.id AS user_id, u.role, u.kyc_tier, u.status
         FROM accounts a JOIN users u ON u.id = a.owner_id
        WHERE a.account_number = $1 AND a.type = 'wallet'`,
      [credit.accountNumber],
    );
    const flags: string[] = [];
    let status: 'credited' | 'unmatched' = 'credited';
    if (!account) status = 'unmatched';
    else {
      if (account.status !== 'active') flags.push('account_inactive');
      const maxBal = await maxBalanceFor(c, account);
      if (maxBal !== null && account.balance + credit.amount > maxBal) flags.push('max_balance_exceeded');
    }

    const row = await one(
      c,
      `INSERT INTO inbound_transfers (provider, session_id, account_number, amount, sender_name, sender_bank, narration, status, flags, account_id, raw)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
       ON CONFLICT (provider, session_id) DO NOTHING RETURNING id`,
      [providerName, credit.sessionId, credit.accountNumber, credit.amount, credit.senderName ?? null, credit.senderBank ?? null,
       credit.narration ?? null, status, flags, account?.id ?? null, JSON.stringify(raw)],
    );
    if (!row) return { status: 'duplicate', duplicate: true }; // lost a race with a concurrent retry

    if (status === 'credited') {
      // The money is already in our settlement account, so it is always credited.
      // Flags (e.g. balance over the KYC tier limit) are for compliance follow-up.
      const settlement = await systemAccountId(c, 'SETTLEMENT');
      await postEntry(c, {
        kind: 'inbound_transfer',
        reference: `IN:${providerName}:${credit.sessionId}`,
        description: `Transfer from ${credit.senderName ?? 'bank'}`,
        metadata: { inboundId: row.id, senderBank: credit.senderBank, narration: credit.narration },
        legs: [
          { accountId: settlement, amount: -credit.amount },
          { accountId: account.id, amount: credit.amount, memo: `Transfer from ${credit.senderName ?? 'bank account'}` },
        ],
      });
      if (flags.length) await audit(c, null, 'inbound.flagged', `user:${account.user_id}`, { flags, amount: credit.amount });
    }
    return { id: row.id, status, flags, duplicate: false };
  });
}

