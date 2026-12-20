import type { Queryable } from '../db.js';

export async function audit(
  q: Queryable,
  actorId: string | null,
  action: string,
  target: string | null,
  data: Record<string, unknown> = {},
  ip?: string,
) {
  await q.query('INSERT INTO audit_logs (actor_id, action, target, ip, data) VALUES ($1, $2, $3, $4, $5)', [
    actorId,
    action,
    target,
    ip ?? null,
    JSON.stringify(data),
  ]);
}
