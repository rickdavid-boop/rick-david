import { z } from 'zod';
import { randomDigits } from '../lib/crypto.js';
import { badRequest } from '../lib/errors.js';
import type { BankingProvider, InboundCredit, TransferRequest, TransferResult } from './types.js';
import { verifyHmacSha512 } from './webhook-signature.js';

/**
 * In-memory stand-in for the switch, for development and tests.
 * Magic account numbers let you exercise every path:
 *   0000000000  -> name enquiry fails
 *   1111111111  -> transfer FAILS (funds are returned)
 *   2222222222  -> transfer stays PENDING until re-queried, then succeeds
 *   3333333333  -> transfer call throws (timeout), provider actually processed it
 *   anything else -> success
 */
export class MockProvider implements BankingProvider {
  readonly name = 'mock';
  private transfers = new Map<string, { req: TransferRequest; result: TransferResult; queries: number }>();

  constructor(private webhookSecret: string) {}

  async listBanks() {
    return [
      { code: '044', name: 'Access Bank' },
      { code: '058', name: 'Guaranty Trust Bank' },
      { code: '011', name: 'First Bank of Nigeria' },
      { code: '033', name: 'United Bank for Africa' },
      { code: '057', name: 'Zenith Bank' },
      { code: '50515', name: 'Moniepoint MFB' },
      { code: '999992', name: 'OPay' },
      { code: '999991', name: 'PalmPay' },
    ];
  }

  async nameEnquiry(bankCode: string, accountNumber: string) {
    if (!/^\d{10}$/.test(accountNumber)) throw badRequest('INVALID_ACCOUNT', 'Account number must be 10 digits');
    if (accountNumber === '0000000000') throw badRequest('NAME_ENQUIRY_FAILED', 'Account not found');
    return { accountName: `TEST ACCOUNT ${accountNumber.slice(-4)}`, nameEnquiryRef: `NE${bankCode}${randomDigits(12)}` };
  }

  async transfer(req: TransferRequest): Promise<TransferResult> {
    const existing = this.transfers.get(req.reference);
    if (existing) return existing.result; // provider-side idempotency
    const sessionId = `MOCK${randomDigits(26)}`;
    let result: TransferResult;
    if (req.accountNumber === '1111111111') result = { status: 'failed', message: 'Beneficiary bank not available' };
    else if (req.accountNumber === '2222222222') result = { status: 'pending', sessionId };
    else result = { status: 'successful', sessionId, providerReference: `P${randomDigits(10)}` };
    this.transfers.set(req.reference, { req, result, queries: 0 });
    if (req.accountNumber === '3333333333') {
      this.transfers.get(req.reference)!.result = { status: 'successful', sessionId };
      throw new Error('ETIMEDOUT (simulated)');
    }
    return result;
  }

  async transferStatus(reference: string): Promise<TransferResult> {
    const t = this.transfers.get(reference);
    if (!t) return { status: 'not_found' };
    t.queries++;
    if (t.result.status === 'pending' && t.queries >= 1) t.result = { ...t.result, status: 'successful' };
    return t.result;
  }

  async createVirtualAccount() {
    return null;
  }

  verifyWebhook(headers: Record<string, string | string[] | undefined>, rawBody: string) {
    return verifyHmacSha512(headers, rawBody, this.webhookSecret);
  }

  parseInbound(body: unknown): InboundCredit {
    return inboundSchema.parse(body);
  }
}

export const inboundSchema = z.object({
  sessionId: z.string().min(1),
  accountNumber: z.string().regex(/^\d{10}$/),
  amount: z.number().int().positive(),
  senderName: z.string().optional(),
  senderBank: z.string().optional(),
  narration: z.string().optional(),
});
