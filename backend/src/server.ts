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
const { activeSigningKey } = await import('./services/signing.js');
await activeSigningKey();
const app = await buildApp();
const stopWorker = config.disableWorker ? () => {} : startWorker(app.log);

await app.listen({ port: config.port, host: '0.0.0.0' });
app.log.info(`banking provider: ${p.name}`);

const shutdown = async () => {
  stopWorker();
  await app.close();
  await pool.end();
  process.exit(0);
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
