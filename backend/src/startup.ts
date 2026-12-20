import { pool, one } from './db.js';
import { migrate } from './migrate.js';
import { provider } from './providers/index.js';
import { InterswitchProvider } from './providers/interswitch.js';

/** Everything the server does once before taking requests. Safe to run on every start. */
export async function prepare(log: (m: string) => void = console.log) {
  const p = provider();
  if (p instanceof InterswitchProvider) p.assertReady();

  await migrate(log);
  // First start on a new server: create the admin from ADMIN_PHONE / ADMIN_PASSWORD if there is none yet.
  const hasAdmin = await one(pool, `SELECT 1 FROM users WHERE role = 'admin' LIMIT 1`);
  const phone = process.env.ADMIN_PHONE;
  const password = process.env.ADMIN_PASSWORD;
  if (!hasAdmin && phone && password) {
    if (password.length < 12) throw new Error('ADMIN_PASSWORD must be at least 12 characters');
    const { createUser } = await import('./services/auth.js');
    await createUser({ role: 'admin', phone, password, fullName: process.env.ADMIN_NAME ?? 'Super Admin' });
    log(`Created first admin ${phone}`);
  }
  const { activeSigningKey } = await import('./services/signing.js');
  await activeSigningKey();
  return p;
}
