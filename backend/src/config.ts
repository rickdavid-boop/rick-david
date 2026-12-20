function req(name: string, fallback?: string): string {
  const v = process.env[name] ?? fallback;
  if (v === undefined || v === '') throw new Error(`Missing required env var ${name}`);
  return v;
}

const isProd = process.env.NODE_ENV === 'production';

export const config = {
  isProd,
  port: Number(process.env.PORT ?? 8080),
  databaseUrl: req('DATABASE_URL', 'postgres://pos:pos@localhost:5432/pos'),
  logLevel: process.env.LOG_LEVEL ?? 'info',
  corsOrigins: (process.env.CORS_ORIGINS ?? '').split(',').map((s) => s.trim()).filter(Boolean),
  codeHmacSecret: req('CODE_HMAC_SECRET', isProd ? undefined : 'dev-only-code-secret'),
  webhookSecret: req('WEBHOOK_SECRET', isProd ? undefined : 'dev-only-webhook-secret'),
  sessionTtlHours: Number(process.env.SESSION_TTL_HOURS ?? 12),
  bankingProvider: (process.env.BANKING_PROVIDER ?? 'mock') as 'mock' | 'interswitch',
  disableWorker: process.env.DISABLE_WORKER === '1',
  timezone: 'Africa/Lagos',
  interswitch: {
    baseUrl: process.env.INTERSWITCH_BASE_URL ?? '',
    passportUrl: process.env.INTERSWITCH_PASSPORT_URL ?? '',
    clientId: process.env.INTERSWITCH_CLIENT_ID ?? '',
    clientSecret: process.env.INTERSWITCH_CLIENT_SECRET ?? '',
    terminalId: process.env.INTERSWITCH_TERMINAL_ID ?? '',
    initiatingEntityCode: process.env.INTERSWITCH_INITIATING_ENTITY_CODE ?? '',
  },
};

if (isProd && config.bankingProvider === 'mock') {
  throw new Error('BANKING_PROVIDER=mock is not allowed in production');
}
