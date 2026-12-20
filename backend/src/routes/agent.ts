import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { cashIn, findCustomerByPhone } from '../services/cashin.js';
import { completeCashout, lookupCashout } from '../services/cashout.js';
import { agentRecent, agentToday } from '../services/wallet.js';
import { amount, auth, parse, phone, pin, requireRole, requireTerminal, uuid, withIdempotency } from './plumbing.js';

export default async function agentRoutes(app: FastifyInstance) {
  app.addHook('preHandler', requireRole('agent'));
  app.addHook('preHandler', requireTerminal);

  app.get('/agent/summary', async (req) => agentToday(auth(req).userId));

  app.get('/agent/transactions', async (req) => {
    const { limit } = parse(z.object({ limit: z.coerce.number().int().optional() }), req.query);
    return agentRecent(auth(req).userId, limit);
  });

  // Step 1: verify the customer's code (typed or scanned) before handing over cash.
  app.post('/agent/cashouts/lookup', async (req) => {
    const body = parse(
      z.union([z.object({ qr: z.string().min(10).max(200) }), z.object({ phone, code: z.string().regex(/^\d{6}$/) })]),
      req.body,
    );
    const a = auth(req);
    return lookupCashout(a.userId, a.terminalId!, body);
  });

  // Step 2: confirm. Safe to retry: returns the same receipt if it already went through on this terminal.
  app.post('/agent/cashouts/:id/complete', async (req) => {
    const { id } = parse(z.object({ id: uuid }), req.params);
    const { code } = parse(z.object({ code: z.string().regex(/^\d{6}$/) }), req.body);
    const a = auth(req);
    return completeCashout(a.userId, a.terminalId!, id, code);
  });

  app.get('/agent/customers/lookup', async (req) => findCustomerByPhone(parse(z.object({ phone }), req.query).phone));

  app.post('/agent/cashins', async (req, reply) => {
    const body = parse(z.object({ customerPhone: phone, amount, pin }), req.body);
    const a = auth(req);
    return withIdempotency(req, reply, 'agent.cashin', { customerPhone: body.customerPhone, amount: body.amount }, () =>
      cashIn(a.userId, a.terminalId!, body.customerPhone, body.amount, body.pin),
    );
  });
}
