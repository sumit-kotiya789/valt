import { VaultError } from './errors.ts';
import { randomBytes } from './sodium.ts';

export const MIN_PASSWORD_LENGTH = 12;

/** Minimum policy enforced in core. The UI adds a zxcvbn strength meter on top. */
export function checkPassword(pw: string): void {
  if ([...pw.normalize('NFC')].length < MIN_PASSWORD_LENGTH) throw new VaultError('WEAK_PASSWORD');
}

export interface GeneratorOptions {
  length: number;
  lower: boolean;
  upper: boolean;
  digits: boolean;
  symbols: boolean;
  avoidAmbiguous: boolean;
}

export const DEFAULT_GENERATOR: GeneratorOptions = {
  length: 24,
  lower: true,
  upper: true,
  digits: true,
  symbols: true,
  avoidAmbiguous: true,
};

/** Unbiased random index in [0, n) via rejection sampling on 32-bit random values. */
function uniform(n: number): number {
  const limit = Math.floor(0x1_0000_0000 / n) * n;
  for (;;) {
    const b = randomBytes(4);
    const v = (b[0]! | (b[1]! << 8) | (b[2]! << 16) | (b[3]! << 24)) >>> 0;
    if (v < limit) return v % n;
  }
}

export function generatePassword(o: GeneratorOptions = DEFAULT_GENERATOR): string {
  const amb = /[Il1O0o]/g;
  const sets = [
    o.lower && 'abcdefghijklmnopqrstuvwxyz',
    o.upper && 'ABCDEFGHIJKLMNOPQRSTUVWXYZ',
    o.digits && '0123456789',
    o.symbols && '!@#$%^&*()-_=+[]{};:,.?/~',
  ]
    .filter((x): x is string => !!x)
    .map((x) => (o.avoidAmbiguous ? x.replace(amb, '') : x));
  if (!sets.length) throw new VaultError('INVALID', 'no character classes');
  const len = Math.max(o.length, sets.length);
  const all = sets.join('');
  for (;;) {
    const pw = Array.from({ length: len }, () => all[uniform(all.length)]).join('');
    if (sets.every((set) => [...pw].some((c) => set.includes(c)))) return pw;
  }
}
