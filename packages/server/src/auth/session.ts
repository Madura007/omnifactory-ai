import crypto from 'node:crypto';
import type { Response } from 'express';
import type { AppDatabase } from '../db/database.js';
import { sha256Hex } from '../services/cryptoEnvelope.js';

export const SESSION_COOKIE_NAME = 'of_session';

export function hashSessionToken(token: string): string {
  return sha256Hex(`of-session:${token}`);
}

export function hashServiceKey(key: string): string {
  return sha256Hex(`of-sa:${key}`);
}

export function createSessionCookie(
  db: AppDatabase,
  userId: string,
  meta: {
    tenantId?: string;
    ttlMs: number;
    ipAddress?: string;
    userAgent?: string;
  },
): { token: string; csrfToken: string; expiresAt: string; sessionId: string } {
  const token = crypto.randomBytes(32).toString('base64url');
  const csrfToken = crypto.randomBytes(24).toString('base64url');
  const expiresAt = new Date(Date.now() + meta.ttlMs).toISOString();
  const session = db.createSession({
    tenantId: meta.tenantId ?? 'default',
    userId,
    tokenHash: hashSessionToken(token),
    csrfToken,
    expiresAt,
    ipAddress: meta.ipAddress,
    userAgent: meta.userAgent,
  });
  return { token, csrfToken, expiresAt, sessionId: session.id };
}

export function setSessionCookie(
  res: Response,
  token: string,
  options: { secure: boolean; maxAgeMs: number },
): void {
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Strict',
    `Max-Age=${Math.floor(options.maxAgeMs / 1000)}`,
  ];
  if (options.secure) {
    parts.push('Secure');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

export function clearSessionCookie(res: Response, options: { secure: boolean }): void {
  const parts = [
    `${SESSION_COOKIE_NAME}=`,
    'Path=/',
    'HttpOnly',
    'SameSite=Strict',
    'Max-Age=0',
  ];
  if (options.secure) {
    parts.push('Secure');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

export function parseCookieHeader(header: string | undefined): Record<string, string> {
  if (!header) return {};
  const result: Record<string, string> = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) {
      try {
        result[key] = decodeURIComponent(val);
      } catch {
        result[key] = val;
      }
    }
  }
  return result;
}
