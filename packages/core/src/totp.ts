/**
 * RFC 6238 TOTP. libsodium has no HMAC-SHA1, so HMAC comes from the platform's WebCrypto
 * (Node, browsers, Tauri webview). No primitive is implemented here.
 */
import { VaultError } from './errors.ts';

export interface TotpParams {
  secret: Uint8Array;
  digits: number;
  period: number;
  algorithm: 'SHA-1' | 'SHA-256' | 'SHA-512';
}

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export function base32Decode(s: string): Uint8Array {
  const clean = s.toUpperCase().replace(/[\s=-]/g, '');
  const out: number[] = [];
  let bits = 0;
  let val = 0;
  for (const c of clean) {
    const i = B32.indexOf(c);
    if (i < 0) throw new VaultError('INVALID', 'base32');
    val = (val << 5) | i;
    bits += 5;
    if (bits >= 8) {
      out.push((val >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Uint8Array.from(out);
}

/** Accepts a bare Base32 secret or an otpauth://totp/ URI. */
export function parseTotp(input: string): TotpParams {
  const t = input.trim();
  if (t.startsWith('otpauth://')) {
    const u = new URL(t);
    if (u.host !== 'totp') throw new VaultError('INVALID', 'only totp');
    const alg = (u.searchParams.get('algorithm') ?? 'SHA1').toUpperCase();
    return {
      secret: base32Decode(u.searchParams.get('secret') ?? ''),
      digits: Number(u.searchParams.get('digits') ?? 6),
      period: Number(u.searchParams.get('period') ?? 30),
      algorithm: alg === 'SHA256' ? 'SHA-256' : alg === 'SHA512' ? 'SHA-512' : 'SHA-1',
    };
  }
  return { secret: base32Decode(t), digits: 6, period: 30, algorithm: 'SHA-1' };
}

export async function hotp(p: TotpParams, counter: number): Promise<string> {
  const msg = new Uint8Array(8);
  new DataView(msg.buffer).setBigUint64(0, BigInt(counter));
  const key = await crypto.subtle.importKey(
    'raw',
    p.secret as BufferSource,
    { name: 'HMAC', hash: p.algorithm },
    false,
    ['sign'],
  );
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, msg));
  const o = mac[mac.length - 1]! & 15;
  const bin = ((mac[o]! & 0x7f) << 24) | (mac[o + 1]! << 16) | (mac[o + 2]! << 8) | mac[o + 3]!;
  return String(bin % 10 ** p.digits).padStart(p.digits, '0');
}

export async function totp(
  p: TotpParams,
  nowMs = Date.now(),
): Promise<{ code: string; remaining: number }> {
  const step = Math.floor(nowMs / 1000 / p.period);
  return { code: await hotp(p, step), remaining: p.period - (Math.floor(nowMs / 1000) % p.period) };
}
