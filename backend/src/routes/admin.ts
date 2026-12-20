import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { pool } from '../db.js';
import * as admin from '../services/admin.js';
import { audit } from '../services/audit.js';
import { createUser } from '../services/auth.js';
import { requeryPayout } from '../services/payouts.js';
import { adminPayments } from '../services/payments.js';
import { getSettings, invalidateSettings, settingsSchema } from '../services/settings.js';
import { auth, listQuery, parse, phone, requireRole, uuid } from './plumbing.js';

export default async function adminRoutes(app: FastifyInstance) {
  app.addHook('preHandler', requireRole('admin'));

  app.get('/admin/stats', async () => admin.stats());
  app.get('/admin/reconciliation', async () => admin.reconciliation());

  app.get('/admin/users', async (req) => {
    const q = parse(listQuery.extend({ role: z.enum(['customer', 'agent', 'admin']).optional(), q: z.string().max(100).optional() }), req.query);
    return admin.listUsers(q);
  });
  app.get('/admin/users/:id', async (req) => admin.getUser(parse(z.object({ id: uuid }), req.params).id));
  app.patch('/admin/users/:id', async (req) => {
    const { id } = parse(z.object({ id: uuid }), req.params);
    const body = parse(
      z.object({ status: z.enum(['active', 'suspended', 'closed']).optional(), kycTier: z.number().int().min(1).max(3).optional(), unlock: z.boolean().optional() }),
      req.body,
    );
    return admin.updateUser(auth(req).userId, id, body, req.ip);
  });

  app.post('/admin/agents', async (req, reply) => {
    const body = parse(
      z.object({
        phone,
        fullName: z.string().trim().min(3).max(100),
        email: z.string().email().optional(),
        password: z.string().min(8).max(128),
        pin: z.string().regex(/^\d{4}$/),
        businessName: z.string().trim().min(2).max(100),
        address: z.string().max(200).optional(),
        state: z.string().max(50).optional(),
        lga: z.string().max(50).optional(),
      }),
      req.body,
    );
    const { businessName, address, state, lga, ...rest } = body;
    const user = await createUser({ ...rest, role: 'agent', agent: { businessName, address, state, lga } });
    await audit(pool, auth(req).userId, 'admin.agent_create', `user:${user.id}`, { phone: user.phone, businessName }, req.ip);
    return reply.code(201).send(user);
  });

  app.post('/admin/admins', async (req, reply) => {
    const body = parse(z.object({ phone, fullName: z.string().trim().min(3).max(100), email: z.string().email().optional(), password: z.string().min(12).max(128) }), req.body);
    const user = await createUser({ ...body, role: 'admin' });
    await audit(pool, auth(req).userId, 'admin.admin_create', `user:${user.id}`, { phone: user.phone }, req.ip);
    return reply.code(201).send(user);
  });

  app.post('/admin/users/:id/adjust', async (req) => {
    const { id } = parse(z.object({ id: uuid }), req.params);
    const body = parse(z.object({ amount: z.number().int(), reason: z.string().min(5).max(300) }), req.body);
    return admin.adjustWallet(auth(req).userId, id, body.amount, body.reason, req.ip);
  });

  app.get('/admin/terminals', async () => admin.listTerminals());
  app.post('/admin/terminals', async (req, reply) => {
    const body = parse(z.object({ serial: z.string().trim().min(3).max(64), model: z.string().max(64).optional(), agentId: uuid.optional() }), req.body);
    return reply.code(201).send(await admin.createTerminal(auth(req).userId, body, req.ip));
  });
  app.patch('/admin/terminals/:id', async (req) => {
    const { id } = parse(z.object({ id: uuid }), req.params);
    const body = parse(z.object({ status: z.enum(['active', 'blocked']).optional(), agentId: uuid.nullable().optional(), rotateSecret: z.boolean().optional() }), req.body);
    return admin.updateTerminal(auth(req).userId, id, body, req.ip);
  });

  app.get('/admin/cashouts', async (req) => admin.listCashouts(parse(listQuery, req.query)));
  app.get('/admin/payments', async (req) => adminPayments(parse(listQuery, req.query)));
  app.get('/admin/payouts', async (req) => admin.listPayouts(parse(listQuery, req.query)));
  app.post('/admin/payouts/:id/requery', async (req) => {
    const { id } = parse(z.object({ id: uuid }), req.params);
    await requeryPayout(id);
    await audit(pool, auth(req).userId, 'admin.payout_requery', `payout:${id}`, {}, req.ip);
    return (await admin.listPayouts({ limit: 200 })).find((p) => p.id === id);
  });
  app.get('/admin/inbound', async (req) => admin.listInbound(parse(listQuery, req.query)));
  app.get('/admin/ledger', async (req) => admin.listEntries(parse(listQuery.extend({ kind: z.string().optional() }), req.query)));
  app.get('/admin/audit', async (req) => admin.listAudit(parse(listQuery, req.query)));

  app.get('/admin/settings', async () => getSettings(pool));
  app.put('/admin/settings', async (req) => {
    const body = parse(settingsSchema, req.body);
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      for (const [key, value] of Object.entries(body)) {
        await client.query(
          `INSERT INTO settings (key, value, updated_by) VALUES ($1, $2, $3)
           ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()`,
          [key, JSON.stringify(value), auth(req).userId],
        );
      }
      await audit(client, auth(req).userId, 'admin.settings_update', null, body, req.ip);
      await client.query('COMMIT');
    } catch (e) {
      await client.query('ROLLBACK');
      throw e;
    } finally {
      client.release();
    }
    invalidateSettings();
    return getSettings(pool);
  });
}
