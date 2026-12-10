import assert from "node:assert/strict";
import { test } from "node:test";
import { base32, makeLimiter, otpauthUri, totp, verifyTotp } from "./totp.ts";

// RFC 6238 appendix B (SHA-1, secret "12345678901234567890"), 8-digit values; the last 6 digits are the 6-digit code.
const secret = Buffer.from("12345678901234567890");
test("RFC 6238 SHA-1 test vectors", () => {
  const v: Array<[number, string]> = [[59, "94287082"], [1111111109, "07081804"], [1111111111, "14050471"], [1234567890, "89005924"], [2000000000, "69279037"], [20000000000, "65353130"]];
  for (const [t, code] of v) assert.equal(totp(secret, t * 1000, 8), code);
  assert.equal(totp(secret, 59_000), "287082");
});
test("verify allows one step either side, no more, and rejects malformed codes", () => {
  const now = 1_700_000_000_000;
  assert.ok(verifyTotp(secret, totp(secret, now), now));
  assert.ok(verifyTotp(secret, totp(secret, now - 30_000), now));
  assert.ok(verifyTotp(secret, totp(secret, now + 30_000), now));
  assert.ok(!verifyTotp(secret, totp(secret, now - 90_000), now));
  assert.ok(!verifyTotp(secret, "12345", now) && !verifyTotp(secret, "abcdef", now));
});
test("base32 and otpauth URI", () => {
  assert.equal(base32(secret), "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ");
  assert.match(otpauthUri(secret, "me"), /^otpauth:\/\/totp\/.+secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ&issuer=/);
});
test("limiter locks after 5 failures for 5 minutes", () => {
  const l = makeLimiter();
  for (let i = 0; i < 5; i++) l.fail(0);
  assert.ok(l.blocked(1000));
  assert.ok(!l.blocked(300_001));
});
