import { buildApp } from './app.js';
import { config } from './config.js';
import { pool } from './db.js';
import { prepare } from './startup.js';
import { startWorker } from './worker.js';

const p = await prepare();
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
