import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

// RFC 6238 TOTP (SHA-1, 30 s, 6 digits): the second factor for pairing a phone. The secret lives only on the desk and in the user's authenticator app.
const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
export const TOTP_STEP_S = 30;

export function base32(buf: Buffer): string {
  let bits = 0, val = 0, out = "";
  for (const b of buf) {
    val = (val << 8) | b;
    bits += 8;
    while (bits >= 5) (out += B32[(val >>> (bits - 5)) & 31]), (bits -= 5);
  }
  return bits ? out + B32[(val << (5 - bits)) & 31] : out;
}
export const newTotpSecret = (): Buffer => randomBytes(20);

export function totp(secret: Buffer, nowMs: number, digits = 6): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(nowMs / 1000 / TOTP_STEP_S)));
  const h = createHmac("sha1", secret).update(counter).digest();
  const o = h[h.length - 1] & 15;
  const n = ((h[o] & 0x7f) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3];
  return String(n % 10 ** digits).padStart(digits, "0");
}

// Accepts the current step and one either side (clock drift). Compares every candidate in constant time.
export function verifyTotp(secret: Buffer, code: string, nowMs: number): boolean {
  if (!/^\d{6}$/.test(code)) return false;
  let ok = false;
  for (const d of [-1, 0, 1]) {
    const want = Buffer.from(totp(secret, nowMs + d * TOTP_STEP_S * 1000));
    ok = timingSafeEqual(want, Buffer.from(code)) || ok;
  }
  return ok;
}

export const otpauthUri = (secret: Buffer, account: string): string =>
  `otpauth://totp/AgenticOps%20Desk:${encodeURIComponent(account)}?secret=${base32(secret)}&issuer=AgenticOps%20Desk&algorithm=SHA1&digits=6&period=30`;

// Lockout after too many wrong codes: 5 failures in a row block further tries for 5 minutes. State is per process.
export function makeLimiter(max = 5, lockMs = 300_000) {
  let fails = 0, until = 0;
  return {
    blocked: (now: number) => now < until,
    fail(now: number) { if (++fails >= max) (fails = 0), (until = now + lockMs); },
    ok() { fails = 0; },
  };
}
