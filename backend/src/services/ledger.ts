import { randomDigits } from '../lib/crypto.js';
import { AppError, unprocessable } from '../lib/errors.js';
import { one, type Client, type Queryable } from '../db.js';

export interface Leg {
  accountId: string;
  amount: number; // kobo; negative = debit (money leaves), positive = credit
  memo?: string;
}

export interface EntryInput {
  kind: string;
  reference: string;
  description: string;
  metadata?: Record<string, unknown>;
  legs: Leg[];
}

/**
 * Post a balanced journal entry. Locks all touched accounts in a fixed order
 * (by id) so concurrent entries cannot deadlock, and refuses to take a
 * non-negative account below zero.
 */
export async function postEntry(c: Client, input: EntryInput): Promise<string> {
  const { legs } = input;
  if (legs.length < 2) throw new Error('entry needs at least two legs');
  for (const l of legs) {
    if (!Number.isSafeInteger(l.amount) || l.amount === 0) throw new Error(`invalid leg amount ${l.amount}`);
  }
  if (legs.reduce((s, l) => s + l.amount, 0) !== 0) throw new Error('entry does not balance');

  const ids = [...new Set(legs.map((l) => l.accountId))].sort();
  const { rows } = await c.query(
    'SELECT id, balance, allow_negative FROM accounts WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE',
    [ids],
  );
  if (rows.length !== ids.length) throw new Error('unknown account in entry');

  const balances = new Map<string, { balance: number; allowNegative: boolean }>(
    rows.map((r) => [r.id, { balance: r.balance, allowNegative: r.allow_negative }]),
  );
  const finals = new Map<string, number>();
  for (const l of legs) finals.set(l.accountId, (finals.get(l.accountId) ?? balances.get(l.accountId)!.balance) + l.amount);
  for (const [id, bal] of finals) {
    if (bal < 0 && !balances.get(id)!.allowNegative) {
      throw new AppError(422, 'INSUFFICIENT_FUNDS', 'Insufficient balance');
    }
  }

  const entry = await one<{ id: string }>(
    c,
    `INSERT INTO journal_entries (kind, reference, description, metadata) VALUES ($1, $2, $3, $4) RETURNING id`,
    [input.kind, input.reference, input.description, JSON.stringify(input.metadata ?? {})],
  );

  const running = new Map<string, number>([...balances].map(([id, b]) => [id, b.balance]));
  for (const l of legs) {
    const after = running.get(l.accountId)! + l.amount;
    running.set(l.accountId, after);
    await c.query(
      'INSERT INTO postings (entry_id, account_id, amount, balance_after, memo) VALUES ($1, $2, $3, $4, $5)',
      [entry!.id, l.accountId, l.amount, after, l.memo ?? null],
    );
  }
  for (const [id, bal] of finals) {
    await c.query('UPDATE accounts SET balance = $2 WHERE id = $1', [id, bal]);
  }
  return entry!.id;
}

export type UserAccountType = 'wallet' | 'hold';

export async function userAccount(q: Queryable, userId: string, type: UserAccountType) {
  const acc = await one<{ id: string; balance: number; account_number: string | null }>(
    q,
    'SELECT id, balance, account_number FROM accounts WHERE owner_id = $1 AND type = $2',
    [userId, type],
  );
  if (!acc) throw unprocessable('NO_ACCOUNT', `User has no ${type} account`);
  return acc;
}

const systemIds = new Map<string, string>();
export async function systemAccountId(q: Queryable, code: 'FEE_INCOME' | 'SETTLEMENT' | 'ADJUSTMENTS'): Promise<string> {
  const cached = systemIds.get(code);
  if (cached) return cached;
  const r = await one<{ id: string }>(q, 'SELECT id FROM accounts WHERE code = $1', [code]);
  if (!r) throw new Error(`system account ${code} missing`);
  systemIds.set(code, r.id);
  return r.id;
}

/** Create wallet + hold accounts for a new user. The wallet gets a virtual account number. */
export async function openUserAccounts(c: Client, userId: string, accountNumber?: string): Promise<void> {
  let nuban = accountNumber;
  for (let i = 0; !nuban && i < 10; i++) {
    const candidate = `9${randomDigits(9)}`;
    const taken = await one(c, 'SELECT 1 FROM accounts WHERE account_number = $1', [candidate]);
    if (!taken) nuban = candidate;
  }
  await c.query(`INSERT INTO accounts (owner_id, type, account_number) VALUES ($1, 'wallet', $2)`, [userId, nuban]);
  await c.query(`INSERT INTO accounts (owner_id, type) VALUES ($1, 'hold')`, [userId]);
}
