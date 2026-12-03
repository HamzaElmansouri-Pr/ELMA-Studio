import { z } from 'zod';
export const TimeSchema = z.strictObject({ numerator: z.string().max(30).regex(/^-?(0|[1-9]\d*)$/), denominator: z.number().int().positive().max(Number.MAX_SAFE_INTEGER) });
export type Time = z.infer<typeof TimeSchema>;
export type Fps = { numerator: number; denominator: number };
const gcd = (a: bigint, b: bigint): bigint => b ? gcd(b, a % b) : a < 0n ? -a : a;
export function time(n: bigint | number, d: bigint | number = 1): Time {
  let numerator = BigInt(n), denominator = BigInt(d);
  if (!denominator) throw Error('Zero time denominator');
  if (denominator < 0n) { numerator = -numerator; denominator = -denominator; }
  const factor = gcd(numerator, denominator);
  return TimeSchema.parse({ numerator: String(numerator / factor), denominator: Number(denominator / factor) });
}
export const zero = time(0);
export const add = (a: Time, b: Time) => time(BigInt(a.numerator) * BigInt(b.denominator) + BigInt(b.numerator) * BigInt(a.denominator), BigInt(a.denominator) * BigInt(b.denominator));
export const subtract = (a: Time, b: Time) => add(a, { ...b, numerator: String(-BigInt(b.numerator)) });
export function compare(a: Time, b: Time) { const delta = BigInt(a.numerator) * BigInt(b.denominator) - BigInt(b.numerator) * BigInt(a.denominator); return delta < 0n ? -1 : delta > 0n ? 1 : 0; }
export const seconds = (a: Time) => Number(a.numerator) / a.denominator;
export const frameTime = (frame: number | bigint, fps: Fps) => time(BigInt(frame) * BigInt(fps.denominator), fps.numerator);
export function framesFloor(value: Time, fps: Fps) { return BigInt(value.numerator) * BigInt(fps.numerator) / (BigInt(value.denominator) * BigInt(fps.denominator)); }
export function aligned(value: Time, fps: Fps) { return (BigInt(value.numerator) * BigInt(fps.numerator)) % (BigInt(value.denominator) * BigInt(fps.denominator)) === 0n; }
export function canonical(value: Time) { const result = time(BigInt(value.numerator), value.denominator); return result.numerator === value.numerator && result.denominator === value.denominator; }
