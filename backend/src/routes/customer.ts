import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { one, pool } from '../db.js';
import { provider } from '../providers/index.js';
import { cancelCashout, createCashout, getCashoutForCustomer } from '../services/cashout.js';
import { createPayout, getPayout, quotePayout } from '../services/payouts.js';
import { cashoutFee, getSettings } from '../services/settings.js';
import { walletHistory, walletSummary } from '../services/wallet.js';
import { amount, auth, parse, pin, requireRole, uuid, withIdempotency } from './plumbing.js';
import { notFound } from '../lib/errors.js';
import { customerPayment, customerPayments, payQr, previewPayment } from '../services/payments.js';

/** Endpoints for any wallet holder (customers and agents). */
export async function walletRoutes(app: FastifyInstance) {
  app.addHook('preHandler', requireRole('customer', 'agent'));

  app.get('/me', async (req) => {
    const u = await one(pool, 'SELECT id, role, phone, full_name, email, kyc_tier, (pin_hash IS NOT NULL) AS has_pin FROM users WHERE id = $1', [
      auth(req).userId,
    ]);
    return { ...u, wallet: await walletSummary(auth(req).userId) };
  });

  app.get('/wallet', async (req) => walletSummary(auth(req).userId));

  app.get('/wallet/transactions', async (req) => {
    const q = parse(z.object({ before: z.coerce.number().int().optional(), limit: z.coerce.number().int().optional() }), req.query);
    return walletHistory(auth(req).userId, q);
  });

  app.get('/banks', async () => provider().listBanks());

  app.post('/banks/name-enquiry', { config: { rateLimit: { max: 30, timeWindow: '10 minutes' } } }, async (req) => {
    const body = parse(z.object({ bankCode: z.string().min(3).max(10), accountNumber: z.string().regex(/^\d{10}$/) }), req.body);
    return provider().nameEnquiry(body.bankCode, body.accountNumber);
  });

  app.get('/transfers/quote', async (req) => quotePayout(parse(z.object({ amount: z.coerce.number().int().positive() }), req.query).amount));

  app.post('/transfers/bank', async (req, reply) => {
    const body = parse(
      z.object({
        amount,
        bankCode: z.string().min(3).max(10),
        accountNumber: z.string().regex(/^\d{10}$/),
        nameEnquiryRef: z.string().max(100).nullish(),
        narration: z.string().max(100).optional(),
        pin,
      }),
      req.body,
    );
    const { pin: _pin, ...fingerprint } = body;
    return withIdempotency(req, reply, 'transfers.bank', fingerprint, () => createPayout(auth(req).userId, body));
  });

  app.get('/transfers/:id', async (req) => {
    const { id } = parse(z.object({ id: uuid }), req.params);
    const p = await getPayout(auth(req).userId, id);
    if (!p) throw notFound('Transfer not found');
    return p;
  });
}

/** Customer-only: create and manage cash-out codes. */
export async function customerRoutes(app: FastifyInstance) {
  app.addHook('preHandler', requireRole('customer'));

  app.get('/cashouts/quote', async (req) => {
    const { amount: a } = parse(z.object({ amount: z.coerce.number().int().positive() }), req.query);
    const { fee } = cashoutFee(await getSettings(pool), a);
    return { amount: a, fee, total: a + fee };
  });

  app.post('/cashouts', async (req, reply) => {
    const body = parse(z.object({ amount, pin }), req.body);
    return withIdempotency(req, reply, 'cashouts.create', { amount: body.amount }, () => createCashout(auth(req).userId, body.amount, body.pin));
  });

  app.get('/cashouts/:id', async (req) => getCashoutForCustomer(auth(req).userId, parse(z.object({ id: uuid }), req.params).id));

  // Scan-to-pay: the customer scans the QR on the agent's phone.
  const qrBody = z.object({ qr: z.string().min(10).max(1000) });
  app.post('/payments/preview', async (req) => previewPayment(auth(req).userId, parse(qrBody, req.body).qr));
  app.post('/payments', async (req, reply) => {
    const body = parse(qrBody.extend({ pin }), req.body);
    return withIdempotency(req, reply, 'payments.create', { qr: body.qr }, () => payQr(auth(req).userId, body.qr, body.pin));
  });
  app.get('/payments', async (req) => customerPayments(auth(req).userId));
  app.get('/payments/:id', async (req) => customerPayment(auth(req).userId, parse(z.object({ id: uuid }), req.params).id));

  app.post('/cashouts/:id/cancel', async (req) => cancelCashout(auth(req).userId, parse(z.object({ id: uuid }), req.params).id));
}
