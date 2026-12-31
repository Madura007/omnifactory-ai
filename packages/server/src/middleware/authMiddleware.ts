import crypto from 'node:crypto';
import type { Request, RequestHandler } from 'express';
import { ROLE_PERMISSIONS, type SystemCode, type UserRole } from '@omnifactory/shared';
import type { AppDatabase } from '../db/database.js';
import {
  SESSION_COOKIE_NAME,
  hashServiceKey,
  hashSessionToken,
  parseCookieHeader,
} from '../auth/session.js';
import { metrics } from '../observability/metrics.js';
import { sendError } from './errorHandler.js';

const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

function safeCompare(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function extractServiceKey(req: Request): string | null {
  const apiKey = req.header('x-api-key');
  if (apiKey && apiKey.trim().startsWith('of_sa_')) {
    return apiKey.trim();
  }
  const auth = req.header('authorization');
  if (auth && auth.toLowerCase().startsWith('bearer ')) {
    const token = auth.slice(7).trim();
    if (token.startsWith('of_sa_')) {
      return token;
    }
  }
  return null;
}

export function createAuthMiddleware(db: AppDatabase): RequestHandler {
  return (req, res, next) => {
    const requestId = req.requestId ?? 'unknown';

    // 1. Service account authentication (no CSRF needed for API key callers)
    const serviceKey = extractServiceKey(req);
    if (serviceKey) {
      const sa = db.getServiceAccountByKeyHash(hashServiceKey(serviceKey));
      if (!sa || sa.status !== 'active') {
        metrics.incAuthFailure('invalid_service_key');
        sendError(res, 401, 'AUTH_REQUIRED', '服务账号凭证无效或已吊销。', requestId);
        return;
      }
      if (sa.expiresAt && new Date(sa.expiresAt).getTime() < Date.now()) {
        metrics.incAuthFailure('expired_service_key');
        sendError(res, 401, 'AUTH_EXPIRED', '服务账号凭证已过期。', requestId);
        return;
      }
      db.updateServiceAccount(sa.id, { lastUsedAt: new Date().toISOString() });
      req.auth = {
        actorType: 'service_account',
        userId: sa.id,
        username: sa.name,
        displayName: sa.name,
        role: sa.role,
        permissions: [...(ROLE_PERMISSIONS[sa.role] ?? [])],
        scopes: sa.scopes,
        tenantId: sa.tenantId,
        csrfToken: '',
      };
      next();
      return;
    }

    // 2. Cookie session authentication
    const cookies = parseCookieHeader(req.headers.cookie);
    const token = cookies[SESSION_COOKIE_NAME];
    if (!token) {
      metrics.incAuthFailure('missing_session');
      sendError(res, 401, 'AUTH_REQUIRED', '请先登录后再访问此接口。', requestId);
      return;
    }

    const session = db.getSessionByTokenHash(hashSessionToken(token));
    if (!session || session.revokedAt) {
      metrics.incAuthFailure('invalid_session');
      sendError(res, 401, 'AUTH_REQUIRED', '登录会话无效或已注销。', requestId);
      return;
    }
    if (new Date(session.expiresAt).getTime() < Date.now()) {
      metrics.incAuthFailure('expired_session');
      sendError(res, 401, 'AUTH_EXPIRED', '登录会话已过期，请重新登录。', requestId);
      return;
    }

    const user = db.getUserById(session.userId);
    if (!user || user.status !== 'active') {
      metrics.incAuthFailure('inactive_user');
      sendError(res, 401, 'AUTH_REQUIRED', '账号已被禁用或不存在。', requestId);
      return;
    }

    // CSRF validation for cookie-based mutating requests
    if (MUTATING_METHODS.has(req.method.toUpperCase())) {
      const providedCsrf = req.header('x-csrf-token') ?? '';
      if (!providedCsrf || !safeCompare(providedCsrf, session.csrfToken)) {
        metrics.incAuthFailure('csrf_invalid');
        sendError(res, 403, 'CSRF_INVALID', '缺少或无效的 CSRF 令牌。', requestId);
        return;
      }
    }

    req.auth = {
      actorType: 'user',
      userId: user.id,
      username: user.username,
      displayName: user.displayName,
      role: user.role,
      permissions: [...(ROLE_PERMISSIONS[user.role] ?? [])],
      scopes: [],
      tenantId: user.tenantId,
      csrfToken: session.csrfToken,
      sessionId: session.id,
    };
    next();
  };
}

export function requirePermission(permission: string): RequestHandler {
  return (req, res, next) => {
    const requestId = req.requestId ?? 'unknown';
    if (!req.auth) {
      sendError(res, 401, 'AUTH_REQUIRED', '请先登录。', requestId);
      return;
    }
    if (req.auth.actorType === 'service_account' && req.auth.scopes.includes(permission)) {
      next();
      return;
    }
    if (!req.auth.permissions.includes(permission)) {
      metrics.incAuthFailure(`forbidden:${permission}`);
      sendError(res, 403, 'FORBIDDEN', `缺少所需权限: ${permission}`, requestId);
      return;
    }
    next();
  };
}

export function requireRole(...roles: UserRole[]): RequestHandler {
  return (req, res, next) => {
    const requestId = req.requestId ?? 'unknown';
    if (!req.auth) {
      sendError(res, 401, 'AUTH_REQUIRED', '请先登录。', requestId);
      return;
    }
    if (!roles.includes(req.auth.role)) {
      metrics.incAuthFailure(`role_denied:${req.auth.role}`);
      sendError(res, 403, 'FORBIDDEN', `仅允许角色 [${roles.join(', ')}] 访问此资源。`, requestId);
      return;
    }
    next();
  };
}

export function requireServiceScope(scope: string): RequestHandler {
  return (req, res, next) => {
    const requestId = req.requestId ?? 'unknown';
    if (!req.auth) {
      sendError(res, 401, 'AUTH_REQUIRED', '请先登录或提供服务凭证。', requestId);
      return;
    }
    if (req.auth.actorType === 'service_account') {
      if (!req.auth.scopes.includes(scope) && !req.auth.scopes.includes('*')) {
        metrics.incAuthFailure(`scope_denied:${scope}`);
        sendError(res, 403, 'FORBIDDEN', `服务账号缺少作用域: ${scope}`, requestId);
        return;
      }
      next();
      return;
    }
    if (req.auth.role === 'admin' || req.auth.permissions.includes('integration:emit')) {
      next();
      return;
    }
    sendError(res, 403, 'FORBIDDEN', `缺少所需权限或作用域: ${scope}`, requestId);
  };
}

export function requireActiveSystem(
  db: AppDatabase,
  codeResolver: (req: Request) => SystemCode | null,
): RequestHandler {
  return (req, res, next) => {
    const requestId = req.requestId ?? 'unknown';
    const code = codeResolver(req);
    if (!code) {
      next();
      return;
    }
    const config = db.getTenantConfig(req.auth?.tenantId ?? 'default');
    if (!config.selectedSystems.includes(code)) {
      sendError(
        res,
        403,
        'SYSTEM_DISABLED',
        `系统 ${code} 当前未在工作空间启用，请先在系统编排器中启用后再执行写操作。`,
        requestId,
      );
      return;
    }
    next();
  };
}
