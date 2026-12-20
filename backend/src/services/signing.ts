import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, sign, verify, type KeyObject } from 'node:crypto';
import { config } from '../config.js';
import { many, one, pool } from '../db.js';

/**
 * Receipt signing with ECDSA P-256 / SHA-256 (DER signatures). Chosen because
 * every Android version can verify it with the built-in Java crypto, without internet.
 *
 * Production: put a PKCS#8 PEM private key in RECEIPT_SIGNING_KEY
 *   openssl genpkey -algorithm EC -pkeyopt ec_paramgen_curve:P-256 -out receipt-key.pem
 * Development: a key is generated once and kept in the database.
 */
let active: { kid: string; key: KeyObject } | undefined;

const kidOf = (pub: KeyObject) => createHash('sha256').update(pub.export({ type: 'spki', format: 'der' })).digest('hex').slice(0, 16);

export async function activeSigningKey(): Promise<{ kid: string; key: KeyObject }> {
  if (active) return active;
  const envPem = process.env.RECEIPT_SIGNING_KEY?.replace(/\\n/g, '\n');
  if (envPem) {
    const key = createPrivateKey(envPem);
    const pub = createPublicKey(key);
    const kid = kidOf(pub);
    await pool.query(
      `INSERT INTO signing_keys (kid, public_pem) VALUES ($1, $2) ON CONFLICT (kid) DO UPDATE SET active = true`,
      [kid, pub.export({ type: 'spki', format: 'pem' })],
    );
    active = { kid, key };
    return active;
  }
  // In test money mode a database-stored key is fine; with real money the key must come from the environment.
  if (config.isProd && !config.testMoneyMode) throw new Error('RECEIPT_SIGNING_KEY is required in production');
  const row = await one(pool, 'SELECT kid, private_pem FROM signing_keys WHERE private_pem IS NOT NULL AND active ORDER BY created_at DESC LIMIT 1');
  if (row) {
    active = { kid: row.kid, key: createPrivateKey(row.private_pem) };
    return active;
  }
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const kid = kidOf(publicKey);
  await pool.query('INSERT INTO signing_keys (kid, public_pem, private_pem) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING', [
    kid,
    publicKey.export({ type: 'spki', format: 'pem' }),
    privateKey.export({ type: 'pkcs8', format: 'pem' }),
  ]);
  active = { kid, key: privateKey };
  return active;
}

/** Public keys agent phones should trust. SPKI DER, base64 — easy to load on Android. */
export async function publicKeys() {
  await activeSigningKey();
  const rows = await many(pool, 'SELECT kid, public_pem FROM signing_keys WHERE active ORDER BY created_at');
  return rows.map((r) => ({
    kid: r.kid as string,
    alg: 'ES256',
    spki: createPublicKey(r.public_pem).export({ type: 'spki', format: 'der' }).toString('base64'),
  }));
}

export const RECEIPT_PREFIX = 'POSRCPT1';

/** Token: POSRCPT1.<kid>.<base64url payload>.<base64url DER signature>; the signature covers everything before the last dot. */
export async function signReceipt(payload: Record<string, unknown>): Promise<string> {
  const { kid, key } = await activeSigningKey();
  const body = `${RECEIPT_PREFIX}.${kid}.${Buffer.from(JSON.stringify(payload)).toString('base64url')}`;
  const sig = sign('sha256', Buffer.from(body), key);
  return `${body}.${sig.toString('base64url')}`;
}

/** Used by tests and the admin console; agent phones do the same check offline. */
export async function verifyReceipt(token: string): Promise<Record<string, any> | null> {
  const parts = token.split('.');
  if (parts.length !== 4 || parts[0] !== RECEIPT_PREFIX) return null;
  const row = await one(pool, 'SELECT public_pem FROM signing_keys WHERE kid = $1 AND active', [parts[1]]);
  if (!row) return null;
  const body = parts.slice(0, 3).join('.');
  const ok = verify('sha256', Buffer.from(body), createPublicKey(row.public_pem), Buffer.from(parts[3]!, 'base64url'));
  return ok ? JSON.parse(Buffer.from(parts[2]!, 'base64url').toString()) : null;
}

export function resetSigningCache() {
  active = undefined;
}
