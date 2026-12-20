import Fastify, { type FastifyError } from 'fastify';
import cors from '@fastify/cors';
import rateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ZodError } from 'zod';
import { config } from './config.js';
import { AppError } from './lib/errors.js';
import adminRoutes from './routes/admin.js';
import agentRoutes from './routes/agent.js';
import { customerRoutes, walletRoutes } from './routes/customer.js';
import publicRoutes from './routes/public.js';
import webhookRoutes from './routes/webhooks.js';

export async function buildApp() {
  const app = Fastify({
    logger: config.logLevel === 'silent' ? false : {
      level: config.logLevel,
      redact: ['req.headers.authorization', 'req.body.password', 'req.body.pin', 'req.body.newPin', 'req.body.currentPin', 'req.body.terminal.secret'],
    },
    trustProxy: true,
    bodyLimit: 256 * 1024,
  });

  // Keep the raw body so webhook signatures can be verified byte-for-byte.
  app.addContentTypeParser('application/json', { parseAs: 'string' }, (req, body, done) => {
    req.rawBody = body as string;
    if (!body) return done(null, {});
    try {
      done(null, JSON.parse(body as string));
    } catch {
      done(new AppError(400, 'INVALID_JSON', 'Request body is not valid JSON'));
    }
  });

  await app.register(cors, { origin: config.corsOrigins.length ? config.corsOrigins : false, credentials: false });
  await app.register(rateLimit, { global: false });

  app.setErrorHandler((err: FastifyError | Error, req, reply) => {
    if (err instanceof AppError) {
      return reply.code(err.status).send({ error: { code: err.code, message: err.message, details: err.details } });
    }
    if (err instanceof ZodError) {
      const first = err.issues[0];
      return reply.code(400).send({
        error: {
          code: 'VALIDATION_ERROR',
          message: first ? `${first.path.join('.') || 'body'}: ${first.message}` : 'Invalid request',
          details: err.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
        },
      });
    }
    const status = (err as FastifyError).statusCode;
    if (status && status < 500) {
      return reply.code(status).send({ error: { code: (err as FastifyError).code ?? 'BAD_REQUEST', message: err.message } });
    }
    req.log.error({ err }, 'unhandled error');
    return reply.code(500).send({ error: { code: 'INTERNAL', message: 'Something went wrong. Please try again.' } });
  });

  await app.register(async (api) => {
    await api.register(publicRoutes);
    await api.register(walletRoutes);
    await api.register(customerRoutes);
    await api.register(agentRoutes);
    await api.register(adminRoutes);
    await api.register(webhookRoutes);
  }, { prefix: '/api/v1' });

  // Serve the built admin dashboard, if present.
  const adminDist = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../admin/dist');
  if (existsSync(adminDist)) {
    await app.register(fastifyStatic, { root: adminDist, prefix: '/admin/' });
    app.get('/admin', (_req, reply) => reply.redirect('/admin/'));
    app.setNotFoundHandler((req, reply) => {
      if (req.method === 'GET' && req.url.startsWith('/admin/')) return reply.sendFile('index.html');
      return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Route not found' } });
    });
  }

  return app;
}
