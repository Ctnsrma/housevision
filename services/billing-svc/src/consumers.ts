import { idempotentHandler, type TxPool } from '@housevision/shared';
import type { Billing } from './billing.js';

export const CONSUMER = 'billing-svc';
/** The user directory, for the name and email on invoices. */
export const BINDINGS = ['user.registered', 'user.updated'];

export function eventHandler(pool: TxPool, billing: Billing) {
  return idempotentHandler({
    pool, consumer: CONSUMER,
    handle: async (evt, tx) => {
      switch (evt.type) {
        case 'user.registered':
        case 'user.updated': return billing.onUser(tx, evt.data as never);
        default: return;
      }
    },
  });
}
