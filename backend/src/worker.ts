import type { FastifyBaseLogger } from 'fastify';
import { pool } from './db.js';
import { expireCashouts } from './services/cashout.js';
import { requeryOpenPayouts } from './services/payouts.js';

/**
 * Background jobs. Safe to run in several API instances at once: each tick
 * takes a Postgres advisory lock, so only one instance does the work.
 */
let running = false;

/** One round of background jobs. Also called directly on hosts without a long-running process. */
export async function workerTick(log: FastifyBaseLogger) {
    if (running) return;
    running = true;
    const c = await pool.connect();
    try {
      const { rows } = await c.query('SELECT pg_try_advisory_lock(727002) AS ok');
      if (!rows[0].ok) return;
      try {
        const expired = await expireCashouts();
        const requeried = await requeryOpenPayouts();
        await pool.query(`DELETE FROM idempotency_keys WHERE created_at < now() - interval '2 days'`);
        await pool.query(`DELETE FROM rate_counters WHERE window_start < now() - interval '1 day'`);
        if (expired || requeried) log.info({ expired, requeried }, 'worker tick');
      } finally {
        await c.query('SELECT pg_advisory_unlock(727002)');
      }
    } catch (err) {
      log.error({ err }, 'worker tick failed');
    } finally {
      c.release();
      running = false;
    }
}

export function startWorker(log: FastifyBaseLogger, intervalMs = 15_000) {
  const tick = () => workerTick(log);
  const timer = setInterval(tick, intervalMs);
  void tick();
  return () => clearInterval(timer);
}
