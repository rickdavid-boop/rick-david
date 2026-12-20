import { buildApp } from './app.js';
import { config } from './config.js';
import { pool } from './db.js';
import { migrate } from './migrate.js';
import { provider } from './providers/index.js';
import { InterswitchProvider } from './providers/interswitch.js';
import { startWorker } from './worker.js';

const p = provider();
if (p instanceof InterswitchProvider) p.assertReady();

await migrate((m) => console.log(m));
// First start on a new server: create the admin from ADMIN_PHONE / ADMIN_PASSWORD if there is none yet.
{
  const { one } = await import('./db.js');
  const { createUser } = await import('./services/auth.js');
  const hasAdmin = await one(pool, `SELECT 1 FROM users WHERE role = 'admin' LIMIT 1`);
  const phone = process.env.ADMIN_PHONE;
  const password = process.env.ADMIN_PASSWORD;
  if (!hasAdmin && phone && password) {
    if (password.length < 12) throw new Error('ADMIN_PASSWORD must be at least 12 characters');
    await createUser({ role: 'admin', phone, password, fullName: process.env.ADMIN_NAME ?? 'Super Admin' });
    console.log(`Created first admin ${phone}`);
  }
}
const { activeSigningKey } = await import('./services/signing.js');
await activeSigningKey();
const app = await buildApp();
const stopWorker = config.disableWorker ? () => {} : startWorker(app.log);

await app.listen({ port: config.port, host: '0.0.0.0' });
app.log.info(`banking provider: ${p.name}${config.testMoneyMode ? ' (TEST MONEY MODE)' : ''}`);

const shutdown = async () => {
  stopWorker();
  await app.close();
  await pool.end();
  process.exit(0);
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
