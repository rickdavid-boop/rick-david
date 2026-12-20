import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { createUser, login, logout, setPin } from '../services/auth.js';
import { pool } from '../db.js';
import { config } from '../config.js';
import { publicKeys } from '../services/signing.js';
import { auth, parse, phone, pin, requireRole } from './plumbing.js';

const password = z.string().min(8, 'Password must be at least 8 characters').max(128);

export default async function publicRoutes(app: FastifyInstance) {
  app.get('/health', async () => {
    await pool.query('SELECT 1');
    return { ok: true, time: new Date(), testMoneyMode: config.testMoneyMode || config.bankingProvider === 'mock' };
  });

  // Public keys that sign payment receipts. Phones cache these to verify receipts offline.
  app.get('/keys', async () => publicKeys());

  app.post('/auth/register', { config: { rateLimit: { max: 5, timeWindow: '10 minutes' } } }, async (req, reply) => {
    const body = parse(
      z.object({
        phone,
        fullName: z.string().trim().min(3).max(100),
        email: z.string().email().optional(),
        password,
        pin,
      }),
      req.body,
    );
    const user = await createUser({ ...body, role: 'customer' });
    return reply.code(201).send(user);
  });

  app.post('/auth/login', { config: { rateLimit: { max: 10, timeWindow: '5 minutes' } } }, async (req) => {
    const body = parse(
      z.object({
        phone,
        password: z.string().min(1).max(128),
        terminal: z.object({ serial: z.string().min(1).max(64), secret: z.string().min(1).max(128) }).optional(),
      }),
      req.body,
    );
    return login({ ...body, ip: req.ip });
  });

  app.post('/auth/logout', { preHandler: requireRole('customer', 'agent', 'admin') }, async (req) => {
    await logout(auth(req).sessionId);
    return { ok: true };
  });

  app.post('/me/pin', { preHandler: requireRole('customer', 'agent') }, async (req) => {
    const body = parse(z.object({ newPin: pin, currentPin: pin.optional() }), req.body);
    await setPin(auth(req).userId, body.newPin, body.currentPin);
    return { ok: true };
  });
}
