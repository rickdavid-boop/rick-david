import { sha256 } from '../lib/crypto.js';
import { AppError, badRequest, conflict } from '../lib/errors.js';
import { one, pool } from '../db.js';

/**
 * Run a money-moving operation at most once per (user, Idempotency-Key).
 * A retry with the same key and body gets the stored response; a retry while
 * the first call is still running gets 409; the same key with a different body gets 422.
 */
export async function idempotent<T>(userId: string, key: string | undefined, route: string, body: unknown, fn: () => Promise<T>) {
  if (!key) throw badRequest('IDEMPOTENCY_KEY_REQUIRED', 'Idempotency-Key header is required');
  if (key.length > 100) throw badRequest('IDEMPOTENCY_KEY_INVALID', 'Idempotency-Key is too long');
  const hash = sha256(JSON.stringify({ route, body }));
  const inserted = await one(
    pool,
    `INSERT INTO idempotency_keys (user_id, key, route, request_hash, status) VALUES ($1, $2, $3, $4, 'processing')
     ON CONFLICT DO NOTHING RETURNING key`,
    [userId, key, route, hash],
  );
  if (!inserted) {
    const prev = await one(pool, 'SELECT * FROM idempotency_keys WHERE user_id = $1 AND key = $2', [userId, key]);
    if (prev.request_hash !== hash) throw new AppError(422, 'IDEMPOTENCY_KEY_REUSED', 'Idempotency-Key was used for a different request');
    if (prev.status === 'processing') throw conflict('REQUEST_IN_PROGRESS', 'This request is still being processed');
    return { replayed: true, status: prev.response_status as number, body: prev.response_body as T };
  }
  try {
    const result = await fn();
    await pool.query(`UPDATE idempotency_keys SET status = 'done', response_status = 200, response_body = $3 WHERE user_id = $1 AND key = $2`, [
      userId,
      key,
      JSON.stringify(result),
    ]);
    return { replayed: false, status: 200, body: result };
  } catch (err) {
    if (err instanceof AppError) {
      // Business-rule rejections happen before anything is committed, so the client may retry with the same key.
      await pool.query('DELETE FROM idempotency_keys WHERE user_id = $1 AND key = $2', [userId, key]);
    } else {
      // Unexpected failure: money may or may not have moved. Never let the same key run again.
      await pool.query(
        `UPDATE idempotency_keys SET status = 'done', response_status = 500, response_body = $3 WHERE user_id = $1 AND key = $2`,
        [userId, key, JSON.stringify({ error: { code: 'OUTCOME_UNKNOWN', message: 'Check your transaction history before retrying' } })],
      );
    }
    throw err;
  }
}
