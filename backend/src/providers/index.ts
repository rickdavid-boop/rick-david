import { config } from '../config.js';
import { InterswitchProvider } from './interswitch.js';
import { MockProvider } from './mock.js';
import type { BankingProvider } from './types.js';

let instance: BankingProvider | undefined;

export function provider(): BankingProvider {
  if (!instance) {
    instance =
      config.bankingProvider === 'interswitch'
        ? new InterswitchProvider(config.interswitch, config.webhookSecret)
        : new MockProvider(config.webhookSecret);
  }
  return instance;
}

/** For tests. */
export function setProvider(p: BankingProvider) {
  instance = p;
}
