import { AppError } from '../lib/errors.js';
import type { Bank, BankingProvider, InboundCredit, NameEnquiryResult, TransferRequest, TransferResult } from './types.js';
import { verifyHmacSha512 } from './webhook-signature.js';

/**
 * Interswitch adapter.
 *
 * The plumbing is done here: OAuth2 client-credentials tokens from Interswitch
 * Passport (cached until shortly before expiry), request timeouts, and the rule
 * that a timeout is reported as "pending", never "failed".
 *
 * Interswitch gives the exact endpoint paths, request fields and response codes
 * for name enquiry, funds transfer, transaction requery and virtual accounts in
 * the API specification they send after onboarding, and these differ by product
 * and version. The four `map*` sections below are the only places to fill in from
 * that document. Until they are filled in, `assertReady()` stops the server from
 * starting with BANKING_PROVIDER=interswitch, so a half-configured integration
 * can never move real money.
 */
export interface InterswitchConfig {
  baseUrl: string;
  passportUrl: string;
  clientId: string;
  clientSecret: string;
  terminalId: string;
  initiatingEntityCode: string;
}

const IMPLEMENTED = false; // flip to true once the map* functions follow your Interswitch spec

export class InterswitchProvider implements BankingProvider {
  readonly name = 'interswitch';
  private token?: { value: string; expiresAt: number };

  constructor(
    private cfg: InterswitchConfig,
    private webhookSecret: string,
  ) {}

  assertReady() {
    const missing = Object.entries(this.cfg).filter(([, v]) => !v).map(([k]) => k);
    if (missing.length) throw new Error(`Interswitch config missing: ${missing.join(', ')}`);
    if (!IMPLEMENTED) {
      throw new Error('Interswitch request mappings are not filled in yet (src/providers/interswitch.ts)');
    }
  }

  // ---- plumbing ------------------------------------------------------------

  private async accessToken(): Promise<string> {
    if (this.token && this.token.expiresAt > Date.now() + 60_000) return this.token.value;
    const basic = Buffer.from(`${this.cfg.clientId}:${this.cfg.clientSecret}`).toString('base64');
    const res = await fetch(this.cfg.passportUrl, {
      method: 'POST',
      headers: { Authorization: `Basic ${basic}`, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'grant_type=client_credentials',
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) throw new Error(`Interswitch token request failed: HTTP ${res.status}`);
    const json = (await res.json()) as { access_token: string; expires_in: number };
    this.token = { value: json.access_token, expiresAt: Date.now() + json.expires_in * 1000 };
    return json.access_token;
  }

  private async call(method: 'GET' | 'POST', path: string, body?: unknown, timeoutMs = 30_000): Promise<{ status: number; json: any }> {
    const token = await this.accessToken();
    const res = await fetch(new URL(path, this.cfg.baseUrl), {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        TerminalId: this.cfg.terminalId,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
    const text = await res.text();
    let json: any = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = { raw: text };
    }
    return { status: res.status, json };
  }

  // ---- operations ----------------------------------------------------------

  async listBanks(): Promise<Bank[]> {
    const { status, json } = await this.call('GET', mapBanks.path);
    if (status !== 200) throw new AppError(502, 'PROVIDER_ERROR', 'Could not load bank list');
    return mapBanks.parse(json);
  }

  async nameEnquiry(bankCode: string, accountNumber: string): Promise<NameEnquiryResult> {
    const { status, json } = await this.call('POST', mapNameEnquiry.path, mapNameEnquiry.body(this.cfg, bankCode, accountNumber), 20_000);
    const parsed = mapNameEnquiry.parse(status, json);
    if (!parsed) throw new AppError(400, 'NAME_ENQUIRY_FAILED', 'Could not verify account name');
    return parsed;
  }

  async transfer(req: TransferRequest): Promise<TransferResult> {
    try {
      const { status, json } = await this.call('POST', mapTransfer.path, mapTransfer.body(this.cfg, req), 60_000);
      return mapTransfer.parse(status, json);
    } catch (err) {
      // Network error or timeout: the switch may or may not have processed it.
      return { status: 'pending', message: `transfer call error: ${(err as Error).message}` };
    }
  }

  async transferStatus(reference: string): Promise<TransferResult> {
    try {
      const { status, json } = await this.call('GET', mapRequery.path(reference));
      return mapRequery.parse(status, json);
    } catch (err) {
      return { status: 'pending', message: `requery error: ${(err as Error).message}` };
    }
  }

  async createVirtualAccount(): Promise<string | null> {
    // Virtual NUBANs come from your sponsor bank / Interswitch collections product.
    // Return null to fall back to a locally generated wallet number until that is set up.
    return null;
  }

  verifyWebhook(headers: Record<string, string | string[] | undefined>, rawBody: string): boolean {
    return verifyHmacSha512(headers, rawBody, this.webhookSecret, 'x-interswitch-signature');
  }

  parseInbound(body: unknown): InboundCredit {
    return mapInbound(body);
  }
}

// ---- fill these in from your Interswitch API specification -----------------

const notMapped = (what: string): never => {
  throw new Error(`Interswitch ${what} mapping not implemented`);
};

const mapBanks = {
  path: '/',
  parse: (_json: any): Bank[] => notMapped('bank list'),
};

const mapNameEnquiry = {
  path: '/',
  body: (_cfg: InterswitchConfig, _bankCode: string, _accountNumber: string): unknown => notMapped('name enquiry'),
  parse: (_status: number, _json: any): NameEnquiryResult | null => notMapped('name enquiry'),
};

const mapTransfer = {
  path: '/',
  body: (_cfg: InterswitchConfig, _req: TransferRequest): unknown => notMapped('transfer'),
  /** Map the switch's response code to successful | failed | pending. Unknown codes must map to pending. */
  parse: (_status: number, _json: any): TransferResult => notMapped('transfer'),
};

const mapRequery = {
  path: (_reference: string) => '/',
  /** Return not_found only when the switch confirms it never received the reference. */
  parse: (_status: number, _json: any): TransferResult => notMapped('requery'),
};

const mapInbound = (_body: any): InboundCredit => notMapped('inbound credit');
