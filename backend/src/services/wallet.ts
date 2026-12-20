import { many, one, pool } from '../db.js';
import { userAccount } from './ledger.js';

export async function walletSummary(userId: string) {
  const wallet = await userAccount(pool, userId, 'wallet');
  const hold = await userAccount(pool, userId, 'hold');
  return { balance: wallet.balance, onHold: hold.balance, accountNumber: wallet.account_number, currency: 'NGN' };
}

/** Wallet statement, newest first, keyset-paginated by posting id. */
export async function walletHistory(userId: string, opts: { before?: number; limit?: number } = {}) {
  const limit = Math.min(Math.max(opts.limit ?? 30, 1), 100);
  const wallet = await userAccount(pool, userId, 'wallet');
  const rows = await many(
    pool,
    `SELECT p.id, p.amount, p.balance_after, p.memo, p.created_at, e.kind, e.reference, e.description, e.metadata
       FROM postings p JOIN journal_entries e ON e.id = p.entry_id
      WHERE p.account_id = $1 AND ($2::bigint IS NULL OR p.id < $2)
      ORDER BY p.id DESC LIMIT $3`,
    [wallet.id, opts.before ?? null, limit],
  );
  return {
    items: rows.map((r) => ({
      id: r.id,
      direction: r.amount > 0 ? 'credit' : 'debit',
      amount: Math.abs(r.amount),
      balanceAfter: r.balance_after,
      kind: r.kind,
      reference: r.reference.split(':')[0] === 'IN' ? r.reference : r.reference.split(':')[0],
      description: r.memo ?? r.description,
      createdAt: r.created_at,
    })),
    nextBefore: rows.length === limit ? rows[rows.length - 1]!.id : null,
  };
}

/** Agent dashboard numbers for today (Africa/Lagos). */
export async function agentToday(agentId: string) {
  const day = `(date_trunc('day', now() AT TIME ZONE 'Africa/Lagos') AT TIME ZONE 'Africa/Lagos')`;
  const co = await one(
    pool,
    `SELECT COUNT(*)::int AS count, COALESCE(SUM(amount),0) AS amount, COALESCE(SUM(agent_commission),0) AS commission
       FROM cashout_requests WHERE agent_id = $1 AND status = 'completed' AND completed_at >= ${day}`,
    [agentId],
  );
  const ci = await one(
    pool,
    `SELECT COUNT(*)::int AS count, COALESCE(SUM(amount),0) AS amount FROM cashins WHERE agent_id = $1 AND created_at >= ${day}`,
    [agentId],
  );
  const wallet = await walletSummary(agentId);
  return {
    float: wallet.balance,
    accountNumber: wallet.accountNumber,
    cashout: { count: co.count, amount: Number(co.amount), commission: Number(co.commission) },
    cashin: { count: ci.count, amount: Number(ci.amount) },
  };
}

export async function agentRecent(agentId: string, limit = 30) {
  return many(
    pool,
    `SELECT * FROM (
       SELECT 'CASH_OUT' AS type, r.reference, r.amount, r.agent_commission AS commission, r.completed_at AS at, u.phone
         FROM cashout_requests r JOIN users u ON u.id = r.customer_id
        WHERE r.agent_id = $1 AND r.status = 'completed'
       UNION ALL
       SELECT 'CASH_IN', c.reference, c.amount, 0, c.created_at, u.phone
         FROM cashins c JOIN users u ON u.id = c.customer_id WHERE c.agent_id = $1
     ) t ORDER BY at DESC LIMIT $2`,
    [agentId, Math.min(limit, 100)],
  ).then((rows) => rows.map((r) => ({ ...r, phone: `${r.phone.slice(0, 4)}***${r.phone.slice(-4)}` })));
}
