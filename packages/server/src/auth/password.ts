import crypto from 'node:crypto';

const SCRYPT_PREFIX = 'scrypt$';
const KEY_LEN = 64;

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, KEY_LEN).toString('hex');
  return `${SCRYPT_PREFIX}${salt}$${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  if (!storedHash.startsWith(SCRYPT_PREFIX)) return false;
  const parts = storedHash.slice(SCRYPT_PREFIX.length).split('$');
  if (parts.length !== 2) return false;
  const [salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;
  const actual = crypto.scryptSync(password, salt, KEY_LEN);
  const expected = Buffer.from(expectedHex, 'hex');
  if (actual.length !== expected.length) return false;
  return crypto.timingSafeEqual(actual, expected);
}

export function validatePasswordPolicy(password: string): { ok: boolean; reason?: string } {
  if (typeof password !== 'string' || password.length < 8) {
    return { ok: false, reason: '密码长度至少为 8 位。' };
  }
  if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) {
    return { ok: false, reason: '密码需同时包含字母和数字。' };
  }
  return { ok: true };
}
