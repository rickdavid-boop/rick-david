import { createPublicKey, randomBytes, verify } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { pool } from '../src/db.js';
import { migrate } from '../src/migrate.js';
import { createUser } from '../src/services/auth.js';
import { adjustWallet } from '../src/services/admin.js';
import { invalidateSettings } from '../src/services/settings.js';
import { resetSigningCache } from '../src/services/signing.js';

let app: FastifyInstance;
const N = (n: number) => n * 100;
let adminId: string, agentId: string, custToken: string, cust2Token: string, agentToken: string;
const serial = 'PHONE-AGENT-01';

async function call(method: string, url: string, token?: string, body?: unknown, idem?: string) {
  const headers: Record<string, string> = {};
  if (token) headers.authorization = `Bearer ${token}`;
  if (idem) headers['idempotency-key'] = idem;
  const r = await app.inject({ method: method as any, url: `/api/v1${url}`, headers, payload: body as any });
  return { status: r.statusCode, body: r.body ? r.json() : undefined };
}

/** What the agent's phone does offline: build a QR from amount + kind. */
function makeQr(k: 'C' | 'P', amount: number, opts: { ts?: number; agent?: string; terminal?: string } = {}) {
  const req = { v: 1, a: opts.agent ?? agentId, t: opts.terminal ?? serial, k, m: amount, n: randomBytes(16).toString('base64url'), ts: opts.ts ?? Math.floor(Date.now() / 1000) };
  return { qr: `POSPAY1:${Buffer.from(JSON.stringify(req)).toString('base64url')}`, req };
}

/** What the agent's phone does offline: verify the customer's receipt with the cached public key. */
function verifyOffline(token: string, keys: { kid: string; spki: string }[], pending: Map<string, { k: string; m: number }>) {
  const parts = token.split('.');
  if (parts.length !== 4 || parts[0] !== 'POSRCPT1') return { ok: false, why: 'format' };
  const key = keys.find((k) => k.kid === parts[1]);
  if (!key) return { ok: false, why: 'unknown key' };
  const pub = createPublicKey({ key: Buffer.from(key.spki, 'base64'), format: 'der', type: 'spki' });
  if (!verify('sha256', Buffer.from(parts.slice(0, 3).join('.')), pub, Buffer.from(parts[3]!, 'base64url'))) return { ok: false, why: 'signature' };
  const p = JSON.parse(Buffer.from(parts[2]!, 'base64url').toString());
  if (p.a !== agentId || p.t !== serial) return { ok: false, why: 'not for this agent' };
  const want = pending.get(p.n);
  if (!want) return { ok: false, why: 'not a pending request on this phone (or already used)' };
  if (want.k !== p.k || want.m !== p.m) return { ok: false, why: 'amount mismatch' };
  pending.delete(p.n);
  return { ok: true, payload: p };
}

beforeAll(async () => {
  await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(() => {});
  invalidateSettings();
  resetSigningCache();
  app = await buildApp();
  adminId = (await createUser({ role: 'admin', phone: '08000000009', password: 'admin-password-123', fullName: 'Admin' })).id;
  agentId = (await createUser({ role: 'agent', phone: '08055555555', password: 'agent-pass-1', pin: '1234', fullName: 'Kemi Agent', agent: { businessName: 'Kemi Phone POS' } })).id;
  const admTok = (await call('POST', '/auth/login', undefined, { phone: '08000000009', password: 'admin-password-123' })).body.token;
  const t = await call('POST', '/admin/terminals', admTok, { serial, model: 'Android phone', agentId });
  agentToken = (await call('POST', '/auth/login', undefined, { phone: '08055555555', password: 'agent-pass-1', terminal: { serial, secret: t.body.deviceSecret } })).body.token;
  const c1 = await createUser({ role: 'customer', phone: '08066666666', password: 'cust-pass-1', pin: '4321', fullName: 'Tunde Bakare' });
  const c2 = await createUser({ role: 'customer', phone: '08077777777', password: 'cust-pass-1', pin: '4321', fullName: 'Ngozi Obi' });
  await adjustWallet(adminId, c1.id, N(40_000), 'Test funding');
  await adjustWallet(adminId, c2.id, N(10_000), 'Test funding');
  custToken = (await call('POST', '/auth/login', undefined, { phone: '08066666666', password: 'cust-pass-1' })).body.token;
  cust2Token = (await call('POST', '/auth/login', undefined, { phone: '08077777777', password: 'cust-pass-1' })).body.token;
});

afterAll(async () => {
  await app.close();
  await pool.end();
});

describe('scan-to-pay with an offline agent phone', () => {
  let keys: { kid: string; spki: string }[];
  const pending = new Map<string, { k: string; m: number }>();

  it('phone downloads its offline profile and keys while online', async () => {
    const r = await call('GET', '/agent/offline-profile', agentToken);
    expect(r.body).toMatchObject({ agentId, businessName: 'Kemi Phone POS', serial });
    keys = r.body.keys;
    expect(keys.length).toBe(1);
  });

  it('cash withdrawal: customer pays, phone verifies receipt offline', async () => {
    const { qr, req } = makeQr('C', N(10_000));
    pending.set(req.n, { k: 'C', m: req.m });
    const pv = await call('POST', '/payments/preview', custToken, { qr });
    expect(pv.body).toMatchObject({ kind: 'cashout', payee: 'Kemi Phone POS', amount: N(10_000), fee: N(50), total: N(10_050) });

    const paid = await call('POST', '/payments', custToken, { qr, pin: '4321' }, 'pay-1');
    expect(paid.status).toBe(200);
    const v = verifyOffline(paid.body.receiptToken, keys, pending);
    expect(v).toMatchObject({ ok: true, payload: { k: 'C', m: N(10_000), c: N(10_030), p: 'Tunde B*****' } });

    expect((await call('GET', '/wallet', custToken)).body.balance).toBe(N(40_000) - N(10_050));
    expect((await call('GET', '/wallet', agentToken)).body.balance).toBe(N(10_030));
  });

  it('the same receipt cannot be used twice on the phone', async () => {
    const list = await call('GET', '/payments', custToken);
    const v = verifyOffline(list.body[0].receiptToken, keys, pending);
    expect(v).toMatchObject({ ok: false });
  });

  it('the same QR cannot be paid twice, by anyone', async () => {
    const { qr } = makeQr('P', N(2_000));
    expect((await call('POST', '/payments', custToken, { qr, pin: '4321' }, 'pay-2')).status).toBe(200);
    // retry from the same app with the same key: same receipt, no double charge
    const again = await call('POST', '/payments', custToken, { qr, pin: '4321' }, 'pay-2');
    expect(again.status).toBe(200);
    // another customer tries the same QR
    const other = await call('POST', '/payments', cust2Token, { qr, pin: '4321' }, 'pay-3');
    expect(other.body.error.code).toBe('ALREADY_PAID');
    // same customer, new idempotency key: returns the existing receipt, still no double charge
    const dup = await call('POST', '/payments', custToken, { qr, pin: '4321' }, 'pay-4');
    expect(dup.status).toBe(200);
    expect((await call('GET', '/wallet', custToken)).body.balance).toBe(N(40_000) - N(10_050) - N(2_000));
  });

  it('purchase: merchant fee is taken from what the merchant receives', async () => {
    const before = (await call('GET', '/wallet', agentToken)).body.balance;
    const { qr, req } = makeQr('P', N(8_000));
    pending.set(req.n, { k: 'P', m: req.m });
    const paid = await call('POST', '/payments', cust2Token, { qr, pin: '4321' }, 'pay-5');
    expect(paid.body).toMatchObject({ kind: 'purchase', amount: N(8_000), fee: 0, total: N(8_000) });
    expect(verifyOffline(paid.body.receiptToken, keys, pending)).toMatchObject({ ok: true, payload: { c: N(7_960) } });
    expect((await call('GET', '/wallet', agentToken)).body.balance - before).toBe(N(7_960));
  });

  it('a forged or edited receipt fails offline verification', async () => {
    const { qr, req } = makeQr('C', N(1_000));
    pending.set(req.n, { k: 'C', m: req.m });
    const paid = await call('POST', '/payments', custToken, { qr, pin: '4321' }, 'pay-6');
    const [pfx, kid, body, sig] = paid.body.receiptToken.split('.');
    const edited = JSON.parse(Buffer.from(body, 'base64url').toString());
    edited.m = N(100_000);
    const forged = [pfx, kid, Buffer.from(JSON.stringify(edited)).toString('base64url'), sig].join('.');
    expect(verifyOffline(forged, keys, pending)).toMatchObject({ ok: false, why: 'signature' });
    expect(verifyOffline(paid.body.receiptToken, keys, pending)).toMatchObject({ ok: true });
  });

  it('a receipt for a QR the phone never showed is rejected (screenshot from elsewhere)', async () => {
    const { qr } = makeQr('C', N(1_000)); // not added to pending
    const paid = await call('POST', '/payments', custToken, { qr, pin: '4321' }, 'pay-7');
    expect(verifyOffline(paid.body.receiptToken, keys, pending)).toMatchObject({ ok: false });
  });

  it('rejects expired QRs, unknown terminals and insufficient balance', async () => {
    expect((await call('POST', '/payments/preview', custToken, { qr: makeQr('C', N(500), { ts: Math.floor(Date.now() / 1000) - 3600 }).qr })).body.error.code).toBe('QR_EXPIRED');
    expect((await call('POST', '/payments/preview', custToken, { qr: makeQr('C', N(500), { terminal: 'STOLEN-1' }).qr })).body.error.code).toBe('UNKNOWN_PAYEE');
    expect((await call('POST', '/payments/preview', custToken, { qr: 'POSPAY1:not-json' })).body.error.code).toBe('INVALID_QR');
    const broke = await call('POST', '/payments', cust2Token, { qr: makeQr('C', N(5_000)).qr, pin: '4321' }, 'pay-8');
    expect(broke.body.error.code).toBe('INSUFFICIENT_FUNDS');
  });

  it('phone can sync what it received when back online, and the ledger balances', async () => {
    const r = await call('GET', '/agent/payments', agentToken);
    expect(r.body.length).toBe(5);
    const rec = await call('GET', '/admin/reconciliation', (await call('POST', '/auth/login', undefined, { phone: '08000000009', password: 'admin-password-123' })).body.token);
    expect(rec.body.healthy).toBe(true);
  });
});
