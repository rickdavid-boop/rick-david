// Entry point for serverless hosts (Vercel). No card needed: free Vercel + free Neon database.
// This deployment is always TEST MONEY MODE (pretend money, mock bank) unless set otherwise,
// and the config safety locks still refuse a real provider in test mode.
import type { IncomingMessage, ServerResponse } from 'node:http';
import { randomBytes } from 'node:crypto';
import pg from 'pg';

const env = process.env;
env.NODE_ENV = 'production';
env.TEST_MONEY_MODE ??= '1';
env.BANKING_PROVIDER ??= 'mock';
env.DISABLE_WORKER = '1';
env.PG_POOL_MAX ??= '3';
// Prefer a direct (non-pooled) connection: migrations and the worker use session advisory locks.
const dbUrl = env.DATABASE_URL_UNPOOLED || env.POSTGRES_URL_NON_POOLING || env.DATABASE_URL || env.POSTGRES_URL;
if (dbUrl) env.DATABASE_URL = dbUrl;

type Handler = (req: IncomingMessage, res: ServerResponse) => void;
let ready: Promise<Handler> | null = null;

/** Secrets the server needs, made once and kept in the database, so nothing has to be typed in. */
async function loadSecrets() {
  const names = ['CODE_HMAC_SECRET', 'WEBHOOK_SECRET'].filter((n) => !env[n]);
  if (!names.length) return;
  const c = new pg.Client({ connectionString: env.DATABASE_URL });
  await c.connect();
  try {
    await c.query('CREATE TABLE IF NOT EXISTS app_secrets (name text PRIMARY KEY, value text NOT NULL)');
    for (const n of names) {
      await c.query('INSERT INTO app_secrets (name, value) VALUES ($1, $2) ON CONFLICT (name) DO NOTHING', [n, randomBytes(32).toString('hex')]);
      env[n] = (await c.query('SELECT value FROM app_secrets WHERE name = $1', [n])).rows[0].value;
    }
  } finally {
    await c.end();
  }
}

async function init(): Promise<Handler> {
  if (!env.DATABASE_URL) throw new Error('NO_DATABASE');
  await loadSecrets();
  const { prepare } = await import('./startup.js');
  await prepare();
  const { buildApp } = await import('./app.js');
  const app = await buildApp();
  await app.ready();
  const { workerTick } = await import('./worker.js');
  let lastTick = 0;
  return (req, res) => {
    if (Date.now() - lastTick > 60_000) {
      lastTick = Date.now();
      void workerTick(app.log);
    }
    // Vercel's rewrite can add "path=" to the query; the routes don't use it.
    if (req.url && /[?&]path=/.test(req.url)) {
      const u = new URL(req.url, 'http://x');
      u.searchParams.delete('path');
      req.url = u.pathname + u.search;
    }
    app.server.emit('request', req, res);
  };
}

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  try {
    ready ??= init().catch((e) => {
      ready = null;
      throw e;
    });
    (await ready)(req, res);
  } catch (e) {
    const msg = (e as Error).message;
    res.statusCode = 503;
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({
      error: {
        code: 'NOT_READY',
        message: msg === 'NO_DATABASE'
          ? 'The server has no database yet. In Vercel open Storage, connect a Neon database to this project, then Redeploy.'
          : `The server could not start: ${msg}`,
      },
    }));
  }
}
