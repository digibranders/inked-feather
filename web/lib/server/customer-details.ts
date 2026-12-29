/* Checking what a customer types. The messages are shown beside the fields of the form. */
import { z } from 'zod';
import { tidyEmail, tidyPhone } from './customer-auth.ts';
import { ApiError } from './errors.ts';
import { placeProblems } from './pincodes.ts';

export type Fields = Record<string, string>;
export interface Address { line1: string; line2: string; landmark: string; city: string; state: string; pincode: string }
export interface Person { name: string; email: string; phone: string }

const text = z.string().trim().catch('');
const addressInput = z.object({ line1: text, line2: text, landmark: text, city: text, state: text, pincode: text }).catch({ line1: '', line2: '', landmark: '', city: '', state: '', pincode: '' });
const personInput = z.object({ name: text, email: text, phone: text }).catch({ name: '', email: '', phone: '' });

export const EMAIL_PROBLEM = 'Enter an email such as name@example.com.';
export const PHONE_PROBLEM = 'Enter a 10-digit Indian mobile number.';
const between = (value: string, least: number, most: number): boolean => value.length >= least && value.length <= most;

export function readAddress(input: unknown): { address: Address; fields: Fields } {
  const address = addressInput.parse(input);
  const fields: Fields = {};
  if (!between(address.line1, 6, 120)) fields.address = 'Enter your house, street and area.';
  if (address.line2.length > 120) fields.line2 = 'Keep this under 120 characters.';
  if (address.landmark.length > 80) fields.landmark = 'Keep this under 80 characters.';
  const missing: Fields = {};
  if (!between(address.city, 2, 60)) missing.city = 'Enter your city.';
  if (!/^\d{6}$/.test(address.pincode)) missing.pincode = 'Enter a 6-digit pincode.';
  return { address, fields: { ...fields, ...(missing.pincode ? {} : placeProblems(address)), ...missing } };
}

/* An empty contact is only a problem where it is needed. */
export function readPerson(input: unknown, needed: { email: boolean; phone: boolean }): { person: Person; fields: Fields } {
  const typed = personInput.parse(input);
  const person = { name: typed.name.replace(/\s+/g, ' '), email: tidyEmail(typed.email), phone: tidyPhone(typed.phone) };
  const fields: Fields = {};
  if (!between(person.name, 2, 80)) fields.name = 'Enter your name.';
  if (!person.email && (needed.email || typed.email)) fields.email = EMAIL_PROBLEM;
  if (!person.phone && (needed.phone || typed.phone)) fields.phone = PHONE_PROBLEM;
  return { person, fields };
}

export function refuse(fields: Fields): void {
  if (Object.keys(fields).length) throw new ApiError('invalid', 'Please check the highlighted details.', 422, undefined, fields);
}
