import { z } from 'zod';
import { many, type Queryable } from '../db.js';

const kobo = z.number().int().nonnegative();

export const settingsSchema = z.object({
  cashout: z.object({
    minAmount: kobo,
    maxAmount: kobo,
    feeBps: z.number().int().min(0).max(10_000), // basis points of amount
    minFee: kobo,
    maxFee: kobo,
    agentShareBps: z.number().int().min(0).max(10_000), // share of the fee paid to the agent
    codeTtlMinutes: z.number().int().min(1).max(1440),
    maxCodeAttempts: z.number().int().min(1).max(10),
  }),
  cashin: z.object({ minAmount: kobo, maxAmount: kobo }),
  // Paying a merchant by scanning their QR. The merchant pays the fee (deducted from what they receive).
  purchase: z.object({
    minAmount: kobo,
    maxAmount: kobo,
    feeBps: z.number().int().min(0).max(10_000),
    maxFee: kobo,
  }),
  // How long a QR shown on the agent's phone stays payable.
  paymentRequestTtlMinutes: z.number().int().min(1).max(1440),
  payout: z.object({
    minAmount: kobo,
    maxAmount: kobo,
    // Flat fee per band; first band whose upTo >= amount applies. upTo null = no ceiling.
    feeBands: z.array(z.object({ upTo: kobo.nullable(), fee: kobo })).min(1),
  }),
  // CBN-style KYC tier limits for customers. null = unlimited.
  tiers: z.record(
    z.enum(['1', '2', '3']),
    z.object({ dailyDebitLimit: kobo.nullable(), maxBalance: kobo.nullable() }),
  ),
  agentDailyDebitLimit: kobo.nullable(),
  security: z.object({
    maxPinAttempts: z.number().int().min(1),
    pinLockMinutes: z.number().int().min(1),
    maxLoginAttempts: z.number().int().min(1),
    loginLockMinutes: z.number().int().min(1),
  }),
});

export type Settings = z.infer<typeof settingsSchema>;

export const defaultSettings: Settings = {
  cashout: {
    minAmount: 100_00,
    maxAmount: 100_000_00,
    feeBps: 50,
    minFee: 50_00,
    maxFee: 200_00,
    agentShareBps: 6000,
    codeTtlMinutes: 15,
    maxCodeAttempts: 3,
  },
  cashin: { minAmount: 100_00, maxAmount: 500_000_00 },
  purchase: { minAmount: 50_00, maxAmount: 5_000_000_00, feeBps: 50, maxFee: 1_000_00 },
  paymentRequestTtlMinutes: 30,
  payout: {
    minAmount: 100_00,
    maxAmount: 1_000_000_00,
    feeBands: [
      { upTo: 5_000_00, fee: 10_00 },
      { upTo: 50_000_00, fee: 25_00 },
      { upTo: null, fee: 50_00 },
    ],
  },
  tiers: {
    '1': { dailyDebitLimit: 50_000_00, maxBalance: 300_000_00 },
    '2': { dailyDebitLimit: 200_000_00, maxBalance: 500_000_00 },
    '3': { dailyDebitLimit: 5_000_000_00, maxBalance: null },
  },
  agentDailyDebitLimit: 10_000_000_00,
  security: { maxPinAttempts: 3, pinLockMinutes: 30, maxLoginAttempts: 5, loginLockMinutes: 15 },
};

let cache: { at: number; value: Settings } | undefined;

export async function getSettings(q: Queryable): Promise<Settings> {
  if (cache && Date.now() - cache.at < 15_000) return cache.value;
  const rows = await many<{ key: string; value: unknown }>(q, 'SELECT key, value FROM settings');
  const merged: Record<string, unknown> = { ...defaultSettings };
  for (const r of rows) merged[r.key] = r.value;
  const value = settingsSchema.parse(merged);
  cache = { at: Date.now(), value };
  return value;
}

export function invalidateSettings() {
  cache = undefined;
}

export function cashoutFee(s: Settings, amount: number) {
  const pct = Math.floor((amount * s.cashout.feeBps) / 10_000);
  const fee = Math.min(Math.max(pct, s.cashout.minFee), s.cashout.maxFee);
  const agentCommission = Math.floor((fee * s.cashout.agentShareBps) / 10_000);
  return { fee, agentCommission };
}

export function payoutFee(s: Settings, amount: number): number {
  const band = s.payout.feeBands.find((b) => b.upTo === null || amount <= b.upTo);
  return band ? band.fee : s.payout.feeBands[s.payout.feeBands.length - 1]!.fee;
}

export function purchaseFee(s: Settings, amount: number): number {
  return Math.min(Math.floor((amount * s.purchase.feeBps) / 10_000), s.purchase.maxFee);
}
