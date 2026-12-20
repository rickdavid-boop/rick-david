export interface Bank {
  code: string;
  name: string;
}

export interface NameEnquiryResult {
  accountName: string;
  /** Reference the switch returns; most NIP integrations require it on the transfer. */
  nameEnquiryRef: string | null;
}

export interface TransferRequest {
  reference: string; // our unique payout reference (idempotency key at the provider)
  amount: number; // kobo
  bankCode: string;
  accountNumber: string;
  accountName: string;
  narration: string;
  nameEnquiryRef: string | null;
  senderName: string;
}

/**
 * successful / failed are FINAL. pending means "we don't know yet": funds stay
 * on hold and the worker re-queries. Never treat a timeout as failed — the
 * money may already have left the settlement account.
 * not_found is only returned by transferStatus, for a reference the provider never received.
 */
export type TransferStatus = 'successful' | 'failed' | 'pending' | 'not_found';

export interface TransferResult {
  status: TransferStatus;
  providerReference?: string;
  sessionId?: string;
  message?: string;
}

export interface InboundCredit {
  sessionId: string;
  accountNumber: string;
  amount: number; // kobo
  senderName?: string;
  senderBank?: string;
  narration?: string;
}

export interface BankingProvider {
  readonly name: string;
  listBanks(): Promise<Bank[]>;
  nameEnquiry(bankCode: string, accountNumber: string): Promise<NameEnquiryResult>;
  transfer(req: TransferRequest): Promise<TransferResult>;
  transferStatus(reference: string): Promise<TransferResult>;
  /** Issue a dedicated virtual account number for a new wallet (null = generate locally). */
  createVirtualAccount(user: { id: string; fullName: string; phone: string }): Promise<string | null>;
  verifyWebhook(headers: Record<string, string | string[] | undefined>, rawBody: string): boolean;
  parseInbound(body: unknown): InboundCredit;
}
