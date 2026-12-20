/**
 * Development only: fills the database with an agent, a terminal, customers and
 * some activity so the dashboard and terminal app have something to show.
 */
import { config } from './config.js';
import { one, pool } from './db.js';
import { migrate } from './migrate.js';
import { createUser } from './services/auth.js';
import { adjustWallet, createTerminal } from './services/admin.js';
import { cashIn } from './services/cashin.js';
import { completeCashout, createCashout } from './services/cashout.js';
import { processInboundCredit } from './services/inbound.js';
import { createPayout } from './services/payouts.js';

if (config.isProd || config.bankingProvider !== 'mock') throw new Error('seed-demo only runs against the mock provider in development');
await migrate();

const exists = await one(pool, `SELECT 1 FROM users WHERE phone = '08011111111'`);
if (exists) {
  console.log('Demo data already present');
  process.exit(0);
}

const admin = await createUser({ role: 'admin', phone: '08000000000', password: 'admin-password-123', fullName: 'Demo Admin' });
const agent = await createUser({
  role: 'agent', phone: '08011111111', password: 'agent-pass-1', pin: '1234', fullName: 'Adaeze Okafor',
  agent: { businessName: 'Ada POS & Provisions', state: 'Lagos', lga: 'Surulere', address: '12 Adeniran Ogunsanya St' },
});
const t = await createTerminal(admin.id, { serial: 'DEMO-TERMINAL-01', model: 'Sunmi P2', agentId: agent.id });
await adjustWallet(admin.id, agent.id, 250_000_00, 'Opening float deposited at HQ');

const customers = [
  ['08022222222', 'Chidi Eze'], ['08033333333', 'Bola Adeyemi'], ['08044444444', 'Musa Ibrahim'],
];
for (const [phone, name] of customers) {
  const c = await createUser({ role: 'customer', phone: phone!, password: 'cust-pass-1', pin: '4321', fullName: name! });
  const acct = await one(pool, `SELECT account_number FROM accounts WHERE owner_id = $1 AND type = 'wallet'`, [c.id]);
  await processInboundCredit('mock', { sessionId: `DEMO-${phone}`, accountNumber: acct.account_number, amount: 45_000_00, senderName: name!.toUpperCase(), senderBank: 'GTBank' }, {});
  for (const amt of [5_000_00, 12_000_00]) {
    const co = await createCashout(c.id, amt, '4321');
    await completeCashout(agent.id, t.id, co.id, co.code);
  }
  await cashIn(agent.id, t.id, phone!, 3_000_00, '1234');
}
const first = await one(pool, `SELECT id FROM users WHERE phone = '08022222222'`);
await createPayout(first.id, { amount: 2_500_00, bankCode: '058', accountNumber: '0123456789', pin: '4321' });
await createPayout(first.id, { amount: 1_000_00, bankCode: '044', accountNumber: '2222222222', pin: '4321' });
await processInboundCredit('mock', { sessionId: 'DEMO-UNMATCHED', accountNumber: '9000000000', amount: 7_500_00, senderName: 'UNKNOWN SENDER' }, {});
const pending = await createCashout(first.id, 4_000_00, '4321');

console.log(`
Demo data ready.
  Admin     phone 08000000000  password admin-password-123
  Agent     phone 08011111111  password agent-pass-1  PIN 1234
  Terminal  serial ${t.serial}  secret ${t.deviceSecret}
  Customers 08022222222 / 08033333333 / 08044444444  password cust-pass-1  PIN 4321
  Pending cash-out for 08022222222: code ${pending.code}  (QR: ${pending.qr})
`);
await pool.end();
