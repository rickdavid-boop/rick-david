import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { pool } from '../src/db.js';
import { migrate } from '../src/migrate.js';
import { signHmacSha512 } from '../src/providers/webhook-signature.js';
import { createUser } from '../src/services/auth.js';
import { expireCashouts } from '../src/services/cashout.js';
import { requeryOpenPayouts } from '../src/services/payouts.js';
import { invalidateSettings } from '../src/services/settings.js';

let app: FastifyInstance;
const N = (naira: number) => naira * 100; // naira -> kobo

async function call(method: string, url: string, opts: { token?: string; body?: unknown; idem?: string | true; headers?: Record<string, string> } = {}) {
  const headers: Record<string, string> = { ...(opts.headers ?? {}) };
  if (opts.token) headers.authorization = `Bearer ${opts.token}`;
  if (opts.idem) headers['idempotency-key'] = opts.idem === true ? randomUUID() : opts.idem;
  const res = await app.inject({ method: method as any, url: `/api/v1${url}`, headers, payload: opts.body as any });
  return { status: res.statusCode, body: res.body ? res.json() : undefined, headers: res.headers };
}

async function fund(accountNumber: string, amount: number, sessionId = randomUUID()) {
  const payload = JSON.stringify({ sessionId, accountNumber, amount, senderName: 'JOHN DOE', senderBank: 'GTBank' });
  const res = await app.inject({
    method: 'POST',
    url: '/api/v1/webhooks/inbound-transfer',
    headers: { 'content-type': 'application/json', 'x-signature': signHmacSha512(payload, 'test-webhook-secret') },
    payload,
  });
  return { status: res.statusCode, body: res.json() };
}

let adminToken: string;
let agentToken: string;
let agentId: string;
let customerToken: string;
let customerNuban: string;
const terminal = { serial: 'PAX-A920-0001', secret: '' };

beforeAll(async () => {
  await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(() => {});
  invalidateSettings();
  app = await buildApp();

  await createUser({ role: 'admin', phone: '08000000001', password: 'admin-password-123', fullName: 'Ops Admin' });
  adminToken = (await call('POST', '/auth/login', { body: { phone: '08000000001', password: 'admin-password-123' } })).body.token;

  const agent = await call('POST', '/admin/agents', {
    token: adminToken,
    body: { phone: '08011111111', fullName: 'Ada Agent', password: 'agent-pass-1', pin: '1234', businessName: 'Ada POS Stores', state: 'Lagos' },
  });
  expect(agent.status).toBe(201);
  agentId = agent.body.id;

  const t = await call('POST', '/admin/terminals', { token: adminToken, body: { serial: terminal.serial, model: 'A920', agentId } });
  expect(t.status).toBe(201);
  terminal.secret = t.body.deviceSecret;

  const reg = await call('POST', '/auth/register', {
    body: { phone: '+2348022222222', fullName: 'Chidi Customer', password: 'cust-pass-1', pin: '4321' },
  });
  expect(reg.status).toBe(201);
  expect(reg.body.phone).toBe('08022222222');
  customerToken = (await call('POST', '/auth/login', { body: { phone: '08022222222', password: 'cust-pass-1' } })).body.token;
  customerNuban = (await call('GET', '/wallet', { token: customerToken })).body.accountNumber;
});

afterAll(async () => {
  await app.close();
  await pool.end();
});

describe('auth', () => {
  it('rejects agent login without a terminal', async () => {
    const r = await call('POST', '/auth/login', { body: { phone: '08011111111', password: 'agent-pass-1' } });
    expect(r.status).toBe(403);
    expect(r.body.error.code).toBe('TERMINAL_REQUIRED');
  });

  it('rejects a wrong terminal secret', async () => {
    const r = await call('POST', '/auth/login', { body: { phone: '08011111111', password: 'agent-pass-1', terminal: { ...terminal, secret: 'nope' } } });
    expect(r.body.error.code).toBe('TERMINAL_INVALID');
  });

  it('logs the agent in on their terminal', async () => {
    const r = await call('POST', '/auth/login', { body: { phone: '08011111111', password: 'agent-pass-1', terminal } });
    expect(r.status).toBe(200);
    agentToken = r.body.token;
  });

  it('keeps customers out of agent and admin routes', async () => {
    expect((await call('GET', '/agent/summary', { token: customerToken })).status).toBe(403);
    expect((await call('GET', '/admin/stats', { token: customerToken })).status).toBe(403);
  });
});

describe('funding', () => {
  it('credits a wallet from a signed inbound transfer, once', async () => {
    const sessionId = 'NIP-SESSION-0001';
    expect((await fund(customerNuban, N(20_000), sessionId)).body.status).toBe('credited');
    expect((await fund(customerNuban, N(20_000), sessionId)).body.status).toBe('credited'); // retry: no double credit
    expect((await call('GET', '/wallet', { token: customerToken })).body.balance).toBe(N(20_000));
  });

  it('rejects a bad webhook signature', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/webhooks/inbound-transfer',
      headers: { 'content-type': 'application/json', 'x-signature': 'ab'.repeat(64) },
      payload: JSON.stringify({ sessionId: 'x', accountNumber: customerNuban, amount: 100 }),
    });
    expect(res.statusCode).toBe(401);
  });

  it('records transfers to unknown accounts as unmatched', async () => {
    expect((await fund('9999999999', N(500))).body.status).toBe('unmatched');
  });

  it('lets admin top up agent float with an audited adjustment', async () => {
    const r = await call('POST', `/admin/users/${agentId}/adjust`, { token: adminToken, body: { amount: N(100_000), reason: 'Cash float deposited at HQ' } });
    expect(r.status).toBe(200);
    expect(r.body.balance).toBe(N(100_000));
  });
});

describe('cash-out', () => {
  let co: any;

  it('creates a code and holds amount + fee', async () => {
    const r = await call('POST', '/cashouts', { token: customerToken, idem: 'co-1', body: { amount: N(5_000), pin: '4321' } });
    expect(r.status).toBe(200);
    co = r.body;
    expect(co.code).toMatch(/^\d{6}$/);
    expect(co.fee).toBe(N(50)); // 0.5% of 5,000 = 25, raised to the ₦50 minimum
    const w = (await call('GET', '/wallet', { token: customerToken })).body;
    expect(w.balance).toBe(N(20_000) - N(5_050));
    expect(w.onHold).toBe(N(5_050));
  });

  it('replays the same response for the same idempotency key', async () => {
    const r = await call('POST', '/cashouts', { token: customerToken, idem: 'co-1', body: { amount: N(5_000), pin: '4321' } });
    expect(r.body.id).toBe(co.id);
    expect(r.headers['idempotent-replayed']).toBe('true');
    expect((await call('GET', '/wallet', { token: customerToken })).body.onHold).toBe(N(5_050));
  });

  it('requires a terminal session for agent routes', async () => {
    const r = await call('POST', '/agent/cashouts/lookup', { token: customerToken, body: { qr: co.qr } });
    expect(r.status).toBe(403);
  });

  it('agent looks up by phone + code and sees a masked customer', async () => {
    const r = await call('POST', '/agent/cashouts/lookup', { token: agentToken, body: { phone: '08022222222', code: co.code } });
    expect(r.status).toBe(200);
    expect(r.body.amount).toBe(N(5_000));
    expect(r.body.customerName).toBe('Chidi C*******');
  });

  it('agent completes, float and commission are credited', async () => {
    const before = (await call('GET', '/agent/summary', { token: agentToken })).body.float;
    const r = await call('POST', `/agent/cashouts/${co.id}/complete`, { token: agentToken, body: { code: co.code } });
    expect(r.status).toBe(200);
    expect(r.body.status).toBe('completed');
    expect(r.body.agentCommission).toBe(N(30)); // 60% of ₦50
    const after = (await call('GET', '/agent/summary', { token: agentToken })).body;
    expect(after.float - before).toBe(N(5_030));
    expect(after.cashout.count).toBe(1);
    expect((await call('GET', '/wallet', { token: customerToken })).body.onHold).toBe(0);
  });

  it('a retry from the same terminal returns the receipt instead of paying twice', async () => {
    const r = await call('POST', `/agent/cashouts/${co.id}/complete`, { token: agentToken, body: { code: co.code } });
    expect(r.status).toBe(200);
    expect(r.body.reference).toBe(co.reference);
    expect((await call('GET', '/agent/summary', { token: agentToken })).body.cashout.count).toBe(1);
  });

  it('a used code cannot be looked up again', async () => {
    const r = await call('POST', '/agent/cashouts/lookup', { token: agentToken, body: { qr: co.qr } });
    expect(r.body.error.code).toBe('ALREADY_PAID');
  });

  it('cancels the request after too many wrong codes and refunds', async () => {
    const c2 = (await call('POST', '/cashouts', { token: customerToken, idem: true, body: { amount: N(1_000), pin: '4321' } })).body;
    const wrong = c2.code === '000000' ? '111111' : '000000';
    for (let i = 0; i < 3; i++) {
      const r = await call('POST', '/agent/cashouts/lookup', { token: agentToken, body: { phone: '08022222222', code: wrong } });
      expect(r.body.error.code).toBe('INVALID_CODE');
    }
    const status = (await call('GET', `/cashouts/${c2.id}`, { token: customerToken })).body;
    expect(status.status).toBe('cancelled');
    expect((await call('GET', '/wallet', { token: customerToken })).body.onHold).toBe(0);
    const r = await call('POST', `/agent/cashouts/${c2.id}/complete`, { token: agentToken, body: { code: c2.code } });
    expect(r.body.error.code).toBe('NOT_PENDING');
  });

  it('wrong code on complete does not hang or pay', async () => {
    const c3 = (await call('POST', '/cashouts', { token: customerToken, idem: true, body: { amount: N(1_000), pin: '4321' } })).body;
    const wrong = c3.code === '000000' ? '111111' : '000000';
    const r = await call('POST', `/agent/cashouts/${c3.id}/complete`, { token: agentToken, body: { code: wrong } });
    expect(r.body.error.code).toBe('INVALID_CODE');
    const fresh = (await call('GET', `/cashouts/${c3.id}`, { token: customerToken })).body;
    expect(fresh.status).toBe('pending');
    await call('POST', `/cashouts/${c3.id}/cancel`, { token: customerToken });
  });

  it('expired codes release funds', async () => {
    const before = (await call('GET', '/wallet', { token: customerToken })).body.balance;
    const c4 = (await call('POST', '/cashouts', { token: customerToken, idem: true, body: { amount: N(1_000), pin: '4321' } })).body;
    await pool.query(`UPDATE cashout_requests SET expires_at = now() - interval '1 second' WHERE id = $1`, [c4.id]);
    expect(await expireCashouts()).toBeGreaterThanOrEqual(1);
    expect((await call('GET', '/wallet', { token: customerToken })).body.balance).toBe(before);
    const r = await call('POST', '/agent/cashouts/lookup', { token: agentToken, body: { qr: c4.qr } });
    expect(r.body.error.code).toBe('NOT_PENDING');
  });

  it('cannot overdraw with many concurrent requests', async () => {
    const bal = (await call('GET', '/wallet', { token: customerToken })).body.balance;
    const each = N(4_000);
    const results = await Promise.all(
      Array.from({ length: 8 }, () => call('POST', '/cashouts', { token: customerToken, idem: true, body: { amount: each, pin: '4321' } })),
    );
    const ok = results.filter((r) => r.status === 200).length;
    expect(ok).toBe(Math.floor(bal / (each + N(50))));
    const w = (await call('GET', '/wallet', { token: customerToken })).body;
    expect(w.balance).toBeGreaterThanOrEqual(0);
    for (const r of results.filter((r) => r.status === 200)) await call('POST', `/cashouts/${r.body.id}/cancel`, { token: customerToken });
  });
});

describe('PIN', () => {
  it('locks after 3 wrong PINs', async () => {
    await createUser({ role: 'customer', phone: '08033333333', password: 'pin-test-pass', fullName: 'Pin Tester', pin: '1111' });
    const tok = (await call('POST', '/auth/login', { body: { phone: '08033333333', password: 'pin-test-pass' } })).body.token;
    for (let i = 0; i < 3; i++) {
      const r = await call('POST', '/cashouts', { token: tok, idem: true, body: { amount: N(500), pin: '9999' } });
      expect(r.body.error.code).toBe('INVALID_PIN');
    }
    const r = await call('POST', '/cashouts', { token: tok, idem: true, body: { amount: N(500), pin: '1111' } });
    expect(r.body.error.code).toBe('PIN_LOCKED');
  });
});

describe('cash-in', () => {
  it('moves float to the customer wallet', async () => {
    const custBefore = (await call('GET', '/wallet', { token: customerToken })).body.balance;
    const look = await call('GET', '/agent/customers/lookup?phone=08022222222', { token: agentToken });
    expect(look.body.customerName).toBe('Chidi C*******');
    const r = await call('POST', '/agent/cashins', { token: agentToken, idem: true, body: { customerPhone: '08022222222', amount: N(3_000), pin: '1234' } });
    expect(r.status).toBe(200);
    expect((await call('GET', '/wallet', { token: customerToken })).body.balance).toBe(custBefore + N(3_000));
  });

  it("respects the customer's tier-1 max balance", async () => {
    const r = await call('POST', '/agent/cashins', { token: agentToken, idem: true, body: { customerPhone: '08022222222', amount: N(290_000), pin: '1234' } });
    expect(r.body.error.code).toBe('MAX_BALANCE_EXCEEDED');
  });
});

describe('bank transfers', () => {
  const send = (accountNumber: string, amount = N(2_000)) =>
    call('POST', '/transfers/bank', { token: customerToken, idem: true, body: { amount, bankCode: '058', accountNumber, pin: '4321' } });

  it('settles a successful transfer', async () => {
    const before = (await call('GET', '/wallet', { token: customerToken })).body.balance;
    const r = await send('0123456789');
    expect(r.body.status).toBe('successful');
    expect(r.body.account_name).toBe('TEST ACCOUNT 6789');
    expect((await call('GET', '/wallet', { token: customerToken })).body.balance).toBe(before - N(2_000) - N(10));
  });

  it('refunds a failed transfer', async () => {
    const before = (await call('GET', '/wallet', { token: customerToken })).body.balance;
    const r = await send('1111111111');
    expect(r.body.status).toBe('failed');
    expect((await call('GET', '/wallet', { token: customerToken })).body.balance).toBe(before);
  });

  it('keeps funds on hold when the outcome is unknown, then settles on requery', async () => {
    const r = await send('2222222222');
    expect(r.body.status).toBe('processing');
    expect((await call('GET', '/wallet', { token: customerToken })).body.onHold).toBe(N(2_010));
    await pool.query(`UPDATE payouts SET next_check_at = now() WHERE id = $1`, [r.body.id]);
    await requeryOpenPayouts();
    expect((await call('GET', `/transfers/${r.body.id}`, { token: customerToken })).body.status).toBe('successful');
    expect((await call('GET', '/wallet', { token: customerToken })).body.onHold).toBe(0);
  });

  it('never refunds on a timeout: requery finds it went through', async () => {
    const r = await send('3333333333');
    expect(r.body.status).toBe('processing');
    await pool.query(`UPDATE payouts SET next_check_at = now() WHERE id = $1`, [r.body.id]);
    await requeryOpenPayouts();
    expect((await call('GET', `/transfers/${r.body.id}`, { token: customerToken })).body.status).toBe('successful');
  });

  it('enforces the tier-1 daily limit', async () => {
    const r = await send('0123456789', N(49_000));
    expect(r.body.error.code).toBe('DAILY_LIMIT_EXCEEDED');
  });
});

describe('admin', () => {
  it('blocking a terminal kills its session', async () => {
    const t = (await call('GET', '/admin/terminals', { token: adminToken })).body[0];
    await call('PATCH', `/admin/terminals/${t.id}`, { token: adminToken, body: { status: 'blocked' } });
    expect((await call('GET', '/agent/summary', { token: agentToken })).status).toBe(401);
    await call('PATCH', `/admin/terminals/${t.id}`, { token: adminToken, body: { status: 'active' } });
  });

  it('stats and statement work', async () => {
    const s = await call('GET', '/admin/stats', { token: adminToken });
    expect(s.status).toBe(200);
    expect(s.body.series).toHaveLength(14);
    const h = await call('GET', '/wallet/transactions?limit=5', { token: customerToken });
    expect(h.body.items.length).toBe(5);
  });

  it('the ledger reconciles to zero after everything above', async () => {
    const r = await call('GET', '/admin/reconciliation', { token: adminToken });
    expect(r.body).toMatchObject({ healthy: true, sumOfAllBalances: 0, accountsWithDrift: [], unbalancedEntries: [] });
  });

  it('the database refuses to edit ledger history', async () => {
    await expect(pool.query('UPDATE postings SET amount = amount + 1')).rejects.toThrow(/append-only/);
  });
});
