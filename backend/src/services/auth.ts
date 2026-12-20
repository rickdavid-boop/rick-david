import { config } from '../config.js';
import { hashSecret, randomToken, sha256, verifySecret } from '../lib/crypto.js';
import { AppError, conflict, unauthorized } from '../lib/errors.js';
import { normalizePhone } from '../lib/format.js';
import { one, pool, tx } from '../db.js';
import { provider } from '../providers/index.js';
import { audit } from './audit.js';
import { openUserAccounts } from './ledger.js';
import { getSettings } from './settings.js';

export type Role = 'customer' | 'agent' | 'admin';

export interface AuthContext {
  sessionId: string;
  userId: string;
  role: Role;
  fullName: string;
  phone: string;
  terminalId: string | null;
}

export async function createUser(input: {
  role: Role;
  phone: string;
  fullName: string;
  email?: string;
  password: string;
  pin?: string;
  kycTier?: number;
  agent?: { businessName: string; address?: string; state?: string; lga?: string };
}) {
  const phone = normalizePhone(input.phone);
  const passwordHash = await hashSecret(input.password);
  const pinHash = input.pin ? await hashSecret(input.pin) : null;
  const nuban = input.role === 'admin' ? null : await provider().createVirtualAccount({ id: '', fullName: input.fullName, phone });

  return tx(async (c) => {
    const exists = await one(c, 'SELECT 1 FROM users WHERE phone = $1', [phone]);
    if (exists) throw conflict('PHONE_TAKEN', 'An account with this phone number already exists');
    const user = await one<{ id: string }>(
      c,
      `INSERT INTO users (role, phone, full_name, email, password_hash, pin_hash, kyc_tier)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
      [input.role, phone, input.fullName.trim(), input.email ?? null, passwordHash, pinHash, input.kycTier ?? (input.role === 'agent' ? 3 : 1)],
    );
    if (input.role !== 'admin') await openUserAccounts(c, user!.id, nuban ?? undefined);
    if (input.role === 'agent' && input.agent) {
      await c.query('INSERT INTO agents (user_id, business_name, address, state, lga) VALUES ($1, $2, $3, $4, $5)', [
        user!.id,
        input.agent.businessName,
        input.agent.address ?? null,
        input.agent.state ?? null,
        input.agent.lga ?? null,
      ]);
    }
    return { id: user!.id, phone };
  });
}

export async function login(input: {
  phone: string;
  password: string;
  ip?: string;
  terminal?: { serial: string; secret: string };
}) {
  const s = await getSettings(pool);
  const phone = normalizePhone(input.phone);
  const u = await one(pool, 'SELECT * FROM users WHERE phone = $1', [phone]);
  // Same error for unknown phone and wrong password so accounts cannot be enumerated.
  const invalid = () => new AppError(401, 'INVALID_CREDENTIALS', 'Invalid phone number or password');
  if (!u) {
    await verifySecret(input.password, 'scrypt$AAAAAAAAAAAAAAAAAAAAAA==$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA='); // equalise timing
    throw invalid();
  }
  if (u.login_locked_until && new Date(u.login_locked_until) > new Date()) {
    throw new AppError(423, 'LOGIN_LOCKED', 'Too many failed logins. Try again later.');
  }
  if (!(await verifySecret(input.password, u.password_hash))) {
    await pool.query(
      `UPDATE users SET failed_login_attempts = failed_login_attempts + 1,
         login_locked_until = CASE WHEN failed_login_attempts + 1 >= $2 THEN now() + make_interval(mins => $3) ELSE NULL END
       WHERE id = $1`,
      [u.id, s.security.maxLoginAttempts, s.security.loginLockMinutes],
    );
    throw invalid();
  }
  if (u.status !== 'active') throw new AppError(403, 'ACCOUNT_INACTIVE', 'Account is not active');

  let terminalId: string | null = null;
  if (u.role === 'agent') {
    if (!input.terminal) throw new AppError(403, 'TERMINAL_REQUIRED', 'Agents must sign in from a registered terminal');
    const t = await one(pool, 'SELECT * FROM terminals WHERE serial = $1', [input.terminal.serial]);
    if (!t || !(await verifySecret(input.terminal.secret, t.device_secret_hash))) {
      throw new AppError(403, 'TERMINAL_INVALID', 'Terminal not recognised');
    }
    if (t.status !== 'active') throw new AppError(403, 'TERMINAL_BLOCKED', 'Terminal is blocked');
    if (t.agent_id !== u.id) throw new AppError(403, 'TERMINAL_NOT_ASSIGNED', 'This terminal is not assigned to you');
    terminalId = t.id;
  } else if (input.terminal) {
    throw new AppError(403, 'TERMINAL_NOT_ALLOWED', 'Only agents can sign in on a terminal');
  }

  const token = randomToken();
  await tx(async (c) => {
    await c.query('UPDATE users SET failed_login_attempts = 0, login_locked_until = NULL WHERE id = $1', [u.id]);
    if (terminalId) {
      // One live session per terminal.
      await c.query('UPDATE sessions SET revoked_at = now() WHERE terminal_id = $1 AND revoked_at IS NULL', [terminalId]);
      await c.query('UPDATE terminals SET last_seen_at = now() WHERE id = $1', [terminalId]);
    }
    await c.query(
      `INSERT INTO sessions (user_id, token_hash, terminal_id, ip, expires_at)
       VALUES ($1, $2, $3, $4, now() + make_interval(hours => $5))`,
      [u.id, sha256(token), terminalId, input.ip ?? null, config.sessionTtlHours],
    );
    await audit(c, u.id, 'auth.login', terminalId ? `terminal:${terminalId}` : null, {}, input.ip);
  });

  return {
    token,
    user: { id: u.id, role: u.role as Role, fullName: u.full_name, phone: u.phone, kycTier: u.kyc_tier, hasPin: !!u.pin_hash },
  };
}

export async function authenticate(token: string): Promise<AuthContext> {
  const row = await one(
    pool,
    `SELECT s.id AS session_id, s.terminal_id, u.id, u.role, u.full_name, u.phone, u.status, t.status AS terminal_status
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       LEFT JOIN terminals t ON t.id = s.terminal_id
      WHERE s.token_hash = $1 AND s.revoked_at IS NULL AND s.expires_at > now()`,
    [sha256(token)],
  );
  if (!row) throw unauthorized('Session expired, please sign in again');
  if (row.status !== 'active') throw new AppError(403, 'ACCOUNT_INACTIVE', 'Account is not active');
  if (row.terminal_id && row.terminal_status !== 'active') throw new AppError(403, 'TERMINAL_BLOCKED', 'Terminal is blocked');
  return {
    sessionId: row.session_id,
    userId: row.id,
    role: row.role,
    fullName: row.full_name,
    phone: row.phone,
    terminalId: row.terminal_id,
  };
}

export async function logout(sessionId: string) {
  await pool.query('UPDATE sessions SET revoked_at = now() WHERE id = $1', [sessionId]);
}

export async function setPin(userId: string, newPin: string, currentPin?: string) {
  const u = await one(pool, 'SELECT pin_hash FROM users WHERE id = $1', [userId]);
  if (u?.pin_hash) {
    const { verifyPin } = await import('./guards.js');
    if (!currentPin) throw new AppError(400, 'CURRENT_PIN_REQUIRED', 'Enter your current PIN');
    await verifyPin(pool, userId, currentPin);
  }
  await pool.query('UPDATE users SET pin_hash = $2, failed_pin_attempts = 0, pin_locked_until = NULL, updated_at = now() WHERE id = $1', [
    userId,
    await hashSecret(newPin),
  ]);
  await audit(pool, userId, 'auth.pin_set', null);
}
