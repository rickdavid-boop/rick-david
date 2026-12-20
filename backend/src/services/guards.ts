import { config } from '../config.js';
import { verifySecret } from '../lib/crypto.js';
import { AppError, tooMany, unprocessable } from '../lib/errors.js';
import { one, type Client, type Queryable } from '../db.js';
import { getSettings } from './settings.js';

/** Fixed-window counter stored in Postgres so it works across multiple API instances. */
export async function hitRateLimit(q: Queryable, key: string, max: number, windowSec: number): Promise<void> {
  const r = await one<{ count: number }>(
    q,
    `INSERT INTO rate_counters (key, window_start, count) VALUES ($1, now(), 1)
     ON CONFLICT (key) DO UPDATE SET
       count        = CASE WHEN rate_counters.window_start < now() - make_interval(secs => $2) THEN 1 ELSE rate_counters.count + 1 END,
       window_start = CASE WHEN rate_counters.window_start < now() - make_interval(secs => $2) THEN now() ELSE rate_counters.window_start END
     RETURNING count`,
    [key, windowSec],
  );
  if (r!.count > max) throw tooMany();
}

/**
 * Verify a user's transaction PIN, locking it after too many failures.
 * Runs on its own (pool) connection so a failed attempt is recorded even
 * when the caller's transaction rolls back.
 */
export async function verifyPin(q: Queryable, userId: string, pin: string): Promise<void> {
  const s = await getSettings(q);
  const u = await one(q, 'SELECT pin_hash, failed_pin_attempts, pin_locked_until FROM users WHERE id = $1', [userId]);
  if (!u?.pin_hash) throw unprocessable('PIN_NOT_SET', 'Set a transaction PIN first');
  if (u.pin_locked_until && new Date(u.pin_locked_until) > new Date()) {
    throw new AppError(423, 'PIN_LOCKED', 'PIN locked after too many wrong attempts. Try again later.');
  }
  if (await verifySecret(pin, u.pin_hash)) {
    if (u.failed_pin_attempts > 0) await q.query('UPDATE users SET failed_pin_attempts = 0 WHERE id = $1', [userId]);
    return;
  }
  const r = await one(
    q,
    `UPDATE users SET
       failed_pin_attempts = failed_pin_attempts + 1,
       pin_locked_until = CASE WHEN failed_pin_attempts + 1 >= $2 THEN now() + make_interval(mins => $3) ELSE NULL END
     WHERE id = $1 RETURNING failed_pin_attempts`,
    [userId, s.security.maxPinAttempts, s.security.pinLockMinutes],
  );
  const left = Math.max(0, s.security.maxPinAttempts - r.failed_pin_attempts);
  throw new AppError(401, 'INVALID_PIN', left > 0 ? `Incorrect PIN. ${left} attempt(s) left.` : 'Incorrect PIN. PIN is now locked.');
}

const dayStartSql = `(date_trunc('day', now() AT TIME ZONE '${config.timezone}') AT TIME ZONE '${config.timezone}')`;

/** Total debited from this user's wallet today (cash-outs + bank transfers + cash-ins they made as agent). */
export async function todaysDebits(q: Queryable, userId: string): Promise<number> {
  const r = await one<{ total: number }>(
    q,
    `SELECT
       COALESCE((SELECT SUM(amount + fee) FROM cashout_requests WHERE customer_id = $1 AND status IN ('pending','completed') AND created_at >= ${dayStartSql}), 0)
     + COALESCE((SELECT SUM(amount + fee) FROM payouts WHERE user_id = $1 AND status <> 'failed' AND created_at >= ${dayStartSql}), 0)
     + COALESCE((SELECT SUM(amount) FROM cashins WHERE agent_id = $1 AND created_at >= ${dayStartSql}), 0)
       AS total`,
    [userId],
  );
  return Number(r!.total);
}

/** Enforce the daily debit limit. Call inside the transaction, after locking the user row. */
export async function checkDailyLimit(c: Client, user: { id: string; role: string; kyc_tier: number }, debit: number) {
  const s = await getSettings(c);
  const limit = user.role === 'agent' ? s.agentDailyDebitLimit : s.tiers[String(user.kyc_tier) as '1' | '2' | '3']?.dailyDebitLimit;
  if (limit == null) return;
  const used = await todaysDebits(c, user.id);
  if (used + debit > limit) {
    throw unprocessable('DAILY_LIMIT_EXCEEDED', 'This transaction exceeds your daily limit', {
      limit,
      used,
      remaining: Math.max(0, limit - used),
    });
  }
}

export async function maxBalanceFor(q: Queryable, user: { role: string; kyc_tier: number }): Promise<number | null> {
  if (user.role !== 'customer') return null;
  const s = await getSettings(q);
  return s.tiers[String(user.kyc_tier) as '1' | '2' | '3']?.maxBalance ?? null;
}

/** Lock and return an active user row. */
export async function lockActiveUser(c: Client, userId: string) {
  const u = await one(c, 'SELECT id, role, full_name, phone, kyc_tier, status FROM users WHERE id = $1 FOR UPDATE', [userId]);
  if (!u) throw unprocessable('USER_NOT_FOUND', 'User not found');
  if (u.status !== 'active') throw new AppError(403, 'ACCOUNT_INACTIVE', 'Account is not active');
  return u as { id: string; role: string; full_name: string; phone: string; kyc_tier: number; status: string };
}
