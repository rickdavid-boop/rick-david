// Starts the POS Pay server on this laptop in TEST MONEY MODE (pretend money, mock bank).
// It brings its own PostgreSQL database (kept in laptop/data), builds the server the first time,
// and prints the address to type into the phone app.
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import EmbeddedPostgres from 'embedded-postgres';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const dataDir = join(here, 'data');
const PORT = Number(process.env.PORT ?? 8080);
const DB_PORT = 54329;

if (Number(process.versions.node.split('.')[0]) < 22) {
  console.error(`Node.js 22 or newer is needed. You have ${process.versions.node}. Get it from https://nodejs.org`);
  process.exit(1);
}

function run(cmd, args, cwd) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { cwd, stdio: 'inherit', shell: process.platform === 'win32' });
    p.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`${cmd} ${args.join(' ')} failed (${code})`))));
  });
}

// 1. Build the server and admin dashboard the first time (or after an update).
for (const [dir, out] of [['backend', 'dist/server.js'], ['admin', 'dist/index.html']]) {
  const cwd = join(root, dir);
  if (!existsSync(join(cwd, out))) {
    console.log(`\n== Building ${dir} (first time only, takes a few minutes) ==`);
    await run('npm', ['ci', '--include=dev'], cwd);
    await run('npm', ['run', 'build'], cwd);
  }
}

// 2. Secrets for this laptop, made once and kept in laptop/data (never put in git).
mkdirSync(dataDir, { recursive: true });
const secretsFile = join(dataDir, 'secrets.json');
if (!existsSync(secretsFile)) {
  const pw = () => randomBytes(12).toString('base64url');
  writeFileSync(secretsFile, JSON.stringify({
    dbPassword: pw(),
    codeHmacSecret: randomBytes(32).toString('hex'),
    webhookSecret: randomBytes(32).toString('hex'),
    adminPhone: '08000000000',
    adminPassword: pw(),
  }, null, 2), { mode: 0o600 });
}
const s = JSON.parse(readFileSync(secretsFile, 'utf8'));

// 3. Start the built-in database.
const pgDir = join(dataDir, 'postgres');
const pg = new EmbeddedPostgres({ databaseDir: pgDir, user: 'pos', password: s.dbPassword, port: DB_PORT, persistent: true, onLog: () => {} });
const fresh = !existsSync(join(pgDir, 'PG_VERSION'));
if (fresh) {
  console.log('\n== Setting up the database (first time only) ==');
  await pg.initialise();
}
await pg.start();
if (fresh) await pg.createDatabase('pos');

// 4. Start the server.
const env = {
  ...process.env,
  NODE_ENV: 'production',
  TEST_MONEY_MODE: '1',
  BANKING_PROVIDER: 'mock',
  PORT: String(PORT),
  DATABASE_URL: `postgres://pos:${encodeURIComponent(s.dbPassword)}@127.0.0.1:${DB_PORT}/pos`,
  CODE_HMAC_SECRET: s.codeHmacSecret,
  WEBHOOK_SECRET: s.webhookSecret,
  ADMIN_PHONE: s.adminPhone,
  ADMIN_PASSWORD: s.adminPassword,
};
const server = spawn(process.execPath, ['dist/server.js'], { cwd: join(root, 'backend'), env, stdio: ['ignore', 'ignore', 'inherit'] });

const ips = Object.values(networkInterfaces()).flat()
  .filter((i) => i && i.family === 'IPv4' && !i.internal).map((i) => i.address);

setTimeout(() => {
  const line = '='.repeat(64);
  console.log(`\n${line}\n  POS Pay server is running on this laptop  (TEST MONEY MODE: pretend money only)\n${line}`);
  console.log('\n  ON YOUR PHONE (same Wi-Fi), in the app tap "Server settings" and type:');
  if (ips.length === 0) console.log('     (no Wi-Fi address found: is this laptop connected to Wi-Fi?)');
  for (const ip of ips) console.log(`     http://${ip}:${PORT}/api/v1/`);
  console.log('\n  ADMIN DASHBOARD (in this laptop\'s browser):');
  console.log(`     http://localhost:${PORT}/admin/`);
  console.log(`     phone: ${s.adminPhone}    password: ${s.adminPassword}`);
  console.log('\n  If Windows asks about the firewall, tap "Allow" (private networks).');
  console.log('  Keep this window open. Press Ctrl+C to stop.\n');
}, 4000);

let stopping = false;
async function stop(code = 0) {
  if (stopping) return;
  stopping = true;
  server.kill();
  await pg.stop().catch(() => {});
  process.exit(code);
}
server.on('exit', (code) => {
  if (!stopping) {
    console.error(`\nThe server stopped (code ${code}). See the message above.`);
    stop(1);
  }
});
process.on('SIGINT', () => stop());
process.on('SIGTERM', () => stop());
