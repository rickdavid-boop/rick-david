import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { forbidden, unauthorized } from '../lib/errors.js';
import { authenticate, type AuthContext, type Role } from '../services/auth.js';
import { idempotent } from '../services/idempotency.js';

declare module 'fastify' {
  interface FastifyRequest {
    auth?: AuthContext;
    rawBody?: string;
  }
}

export function requireRole(...roles: Role[]) {
  return async (req: FastifyRequest) => {
    const header = req.headers.authorization;
    if (!header?.startsWith('Bearer ')) throw unauthorized();
    req.auth = await authenticate(header.slice(7));
    if (!roles.includes(req.auth.role)) throw forbidden();
  };
}

/** Agent endpoints only work from a session opened on a registered terminal. */
export const requireTerminal = async (req: FastifyRequest) => {
  if (!req.auth?.terminalId) throw forbidden('This action must be performed on a registered terminal');
};

export const auth = (req: FastifyRequest) => req.auth!;

export function parse<T extends z.ZodType>(schema: T, data: unknown): z.infer<T> {
  return schema.parse(data ?? {});
}

export async function withIdempotency<T>(req: FastifyRequest, reply: FastifyReply, route: string, body: unknown, fn: () => Promise<T>) {
  const key = req.headers['idempotency-key'];
  const r = await idempotent(auth(req).userId, typeof key === 'string' ? key : undefined, route, body, fn);
  if (r.replayed) reply.header('Idempotent-Replayed', 'true');
  return reply.code(r.status).send(r.body);
}

export const amount = z.number().int().positive().max(100_000_000_00);
export const pin = z.string().regex(/^\d{4}$/, 'PIN must be 4 digits');
export const phone = z.string().min(10).max(14);
export const uuid = z.string().uuid();
export const listQuery = z.object({
  limit: z.coerce.number().int().optional(),
  offset: z.coerce.number().int().min(0).optional(),
  status: z.string().optional(),
});
