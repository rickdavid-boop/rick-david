import { pool } from './db.js';
import { migrate } from './migrate.js';
import { createUser } from './services/auth.js';

const phone = process.env.ADMIN_PHONE;
const password = process.env.ADMIN_PASSWORD;
if (!phone || !password || password.length < 12) {
  console.error('Set ADMIN_PHONE and ADMIN_PASSWORD (12+ characters) in .env');
  process.exit(1);
}
await migrate();
const u = await createUser({ role: 'admin', phone, password, fullName: process.env.ADMIN_NAME ?? 'Super Admin' });
console.log(`Admin created: ${u.phone}`);
await pool.end();
