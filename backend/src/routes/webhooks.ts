import type { FastifyInstance } from 'fastify';
import { unauthorized } from '../lib/errors.js';
import { provider } from '../providers/index.js';
import { processInboundCredit } from '../services/inbound.js';

export default async function webhookRoutes(app: FastifyInstance) {
  // The provider calls this when money lands in a wallet's virtual account.
  app.post('/webhooks/inbound-transfer', async (req) => {
    const p = provider();
    if (!p.verifyWebhook(req.headers, req.rawBody ?? '')) throw unauthorized('Invalid webhook signature');
    const credit = p.parseInbound(req.body);
    const result = await processInboundCredit(p.name, credit, req.body);
    req.log.info({ sessionId: credit.sessionId, result }, 'inbound transfer');
    return { received: true, status: result.status };
  });
}
