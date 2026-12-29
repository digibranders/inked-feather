/* Where to send the money for a returned book that was paid for in cash: a UPI ID or a bank account, given by the customer. */
import { z } from 'zod';
import type { RefundTo } from '../../db/schema.ts';
import type { Fields } from './customer-details.ts';

const text = z.string().catch('');
const RefundToInput = z.object({ kind: text, upi: text, name: text, account: text, ifsc: text }).catch({ kind: '', upi: '', name: '', account: '', ifsc: '' });
const packed = (value: string): string => value.replace(/\s/g, '');

/* The same rules are in site/js/api.js for the shop without a server. */
export function readRefundTo(input: unknown): { to: RefundTo | null; fields: Fields } {
  const given = RefundToInput.parse(input);
  const fields: Fields = {};
  if (given.kind === 'bank') {
    const [name, account, ifsc] = [given.name.trim().replace(/\s+/g, ' '), given.account.replace(/[\s-]/g, ''), packed(given.ifsc).toUpperCase()];
    if (name.length < 2 || name.length > 80) fields.accountName = 'Enter the name on the account.';
    if (!/^\d{9,18}$/.test(account)) fields.account = 'Enter the account number: 9 to 18 digits.';
    if (!/^[A-Z]{4}0[A-Z0-9]{6}$/.test(ifsc)) fields.ifsc = 'Enter the IFSC code, like HDFC0001234.';
    return { to: Object.keys(fields).length ? null : { kind: 'bank', name, account, ifsc }, fields };
  }
  const upi = packed(given.upi).toLowerCase();
  if (!/^[a-z0-9._-]{2,100}@[a-z][a-z0-9]{1,63}$/.test(upi)) fields.upi = 'Enter your UPI ID, like name@okaxis.';
  return { to: fields.upi ? null : { kind: 'upi', upi }, fields };
}

/* Enough for the customer to know it is theirs. Order pages also open from a link, so the full details are never sent back. */
export function hiddenRefundTo(to: RefundTo | null): string {
  if (!to) return '';
  if (to.kind === 'bank') return `bank account ending ${to.account.slice(-4)}`;
  const at = to.upi.indexOf('@');
  return `UPI ID ${to.upi.slice(0, 2)}***${to.upi.slice(at)}`;
}
