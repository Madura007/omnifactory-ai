import { Router } from 'express';
import { ROLE_PERMISSIONS, type AuthMeResponse } from '@omnifactory/shared';
import type { AppConfig } from '../config/env.js';
import type { AppDatabase } from '../db/database.js';
import { hashPassword, validatePasswordPolicy, verifyPassword } from '../auth/password.js';
import { clearSessionCookie, createSessionCookie, setSessionCookie } from '../auth/session.js';
import { createAuthMiddleware } from '../middleware/authMiddleware.js';
import { AppError } from '../middleware/errorHandler.js';
import { createRateLimiter } from '../middleware/rateLimit.js';
import { metrics } from '../observability/metrics.js';
import { recordAudit, recordRequestAudit } from '../services/auditService.js';

const MAX_FAILED_ATTEMPTS = 5;
const LOCKOUT_MS = 10 * 60 * 1000;

export function createAuthRouter(db: AppDatabase, config: AppConfig): Router {
  const router = Router();
  const isSecureCookie = config.appMode === 'production';
  const authMiddleware = createAuthMiddleware(db);
  const loginLimiter = createRateLimiter({
    windowMs: 60_000,
    max: 10,
    keyPrefix: 'login',
    message: '登录尝试过于频繁，请 1 分钟后再试。',
  });

  router.post('/login', loginLimiter, (req, res, next) => {
    try {
      const body = (req.body ?? {}) as { username?: string; password?: string };
      const username = typeof body.username === 'string' ? body.username.trim() : '';
      const password = typeof body.password === 'string' ? body.password : '';

      if (!username || !password) {
        throw new AppError(400, 'INVALID_CREDENTIALS', '请输入用户名和密码。');
      }

      const user = db.getUserByUsername(username);
      const requestId = req.requestId ?? 'unknown';
      const ipAddress = req.ip || req.socket.remoteAddress || undefined;

      if (!user) {
        metrics.incAuthFailure('unknown_user');
        recordAudit(db, {
          actorId: 'anonymous',
          actorName: username,
          actorRole: 'unknown',
          actorType: 'user',
          action: 'auth.login',
          resourceType: 'session',
          resourceId: username,
          requestId,
          ipAddress,
          result: 'denied',
        });
        throw new AppError(401, 'INVALID_CREDENTIALS', '用户名或密码错误。');
      }

      if (user.status === 'disabled') {
        metrics.incAuthFailure('disabled_user');
        throw new AppError(403, 'ACCOUNT_DISABLED', '该账号已被禁用，请联系管理员。');
      }

      if (user.lockedUntil && new Date(user.lockedUntil).getTime() > Date.now()) {
        metrics.incAuthFailure('account_locked');
        throw new AppError(
          423,
          'ACCOUNT_LOCKED',
          '账号因多次登录失败已临时锁定，请稍后再试。',
          { lockedUntil: user.lockedUntil },
        );
      }

      const passwordOk = verifyPassword(password, user.passwordHash);
      if (!passwordOk) {
        const nextAttempts = user.failedAttempts + 1;
        const lockedUntil =
          nextAttempts >= MAX_FAILED_ATTEMPTS
            ? new Date(Date.now() + LOCKOUT_MS).toISOString()
            : null;
        db.updateUser(user.id, {
          failedAttempts: nextAttempts,
          status: lockedUntil ? 'locked' : 'active',
          lockedUntil,
        });
        metrics.incAuthFailure('bad_password');
        recordAudit(db, {
          tenantId: user.tenantId,
          actorId: user.id,
          actorName: user.displayName,
          actorRole: user.role,
          actorType: 'user',
          action: 'auth.login',
          resourceType: 'session',
          resourceId: user.id,
          afterSummary: { failedAttempts: nextAttempts, locked: Boolean(lockedUntil) },
          requestId,
          ipAddress,
          result: 'denied',
        });
        throw new AppError(
          lockedUntil ? 423 : 401,
          lockedUntil ? 'ACCOUNT_LOCKED' : 'INVALID_CREDENTIALS',
          lockedUntil ? '密码连续错误次数过多，账号已锁定 10 分钟。' : '用户名或密码错误。',
        );
      }

      // Reset lockout counter on success
      db.updateUser(user.id, { failedAttempts: 0, lockedUntil: null, status: 'active' });

      const session = createSessionCookie(db, user.id, {
        tenantId: user.tenantId,
        ttlMs: config.sessionTtlMs,
        ipAddress,
        userAgent: req.header('user-agent'),
      });
      setSessionCookie(res, session.token, {
        secure: isSecureCookie && Boolean(req.secure || req.header('x-forwarded-proto') === 'https'),
        maxAgeMs: config.sessionTtlMs,
      });

      recordAudit(db, {
        tenantId: user.tenantId,
        actorId: user.id,
        actorName: user.displayName,
        actorRole: user.role,
        actorType: 'user',
        action: 'auth.login',
        resourceType: 'session',
        resourceId: session.sessionId,
        requestId,
        ipAddress,
        result: 'success',
      });

      const flags = db.listFeatureFlags().reduce(
        (acc, f) => {
          acc[f.key] = f.enabled;
          return acc;
        },
        {} as Record<string, boolean>,
      );

      const response: AuthMeResponse = {
        user: {
          id: user.id,
          tenantId: user.tenantId,
          username: user.username,
          displayName: user.displayName,
          role: user.role,
          status: 'active',
          createdAt: user.createdAt,
          updatedAt: user.updatedAt,
        },
        permissions: [...(ROLE_PERMISSIONS[user.role] ?? [])],
        csrfToken: session.csrfToken,
        appMode: config.appMode,
        featureFlags: flags,
      };
      res.json(response);
    } catch (err) {
      next(err);
    }
  });

  router.post('/logout', authMiddleware, (req, res) => {
    if (req.auth?.sessionId) {
      db.revokeSession(req.auth.sessionId);
    }
    recordRequestAudit(db, req, {
      action: 'auth.logout',
      resourceType: 'session',
      resourceId: req.auth?.sessionId ?? req.auth?.userId ?? 'unknown',
      result: 'success',
    });
    clearSessionCookie(res, {
      secure: isSecureCookie && Boolean(req.secure || req.header('x-forwarded-proto') === 'https'),
    });
    res.json({ ok: true });
  });

  router.get('/me', authMiddleware, (req, res) => {
    const auth = req.auth!;
    const flags = db.listFeatureFlags().reduce(
      (acc, f) => {
        acc[f.key] = f.enabled;
        return acc;
      },
      {} as Record<string, boolean>,
    );
    const userRow = auth.actorType === 'user' ? db.getUserById(auth.userId) : null;
    const response: AuthMeResponse = {
      user: userRow
        ? {
            id: userRow.id,
            tenantId: userRow.tenantId,
            username: userRow.username,
            displayName: userRow.displayName,
            role: userRow.role,
            status: userRow.status,
            lockedUntil: userRow.lockedUntil,
            createdAt: userRow.createdAt,
            updatedAt: userRow.updatedAt,
          }
        : {
            id: auth.userId,
            tenantId: auth.tenantId,
            username: auth.username,
            displayName: auth.displayName,
            role: auth.role,
            status: 'active',
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          },
      permissions: auth.permissions,
      csrfToken: auth.csrfToken,
      appMode: config.appMode,
      featureFlags: flags,
    };
    res.json(response);
  });

  router.post('/change-password', authMiddleware, (req, res, next) => {
    try {
      const auth = req.auth!;
      if (auth.actorType !== 'user') {
        throw new AppError(400, 'NOT_APPLICABLE', '服务账号不支持修改密码。');
      }
      const body = (req.body ?? {}) as { currentPassword?: string; newPassword?: string };
      const currentPassword = typeof body.currentPassword === 'string' ? body.currentPassword : '';
      const newPassword = typeof body.newPassword === 'string' ? body.newPassword : '';

      const user = db.getUserById(auth.userId);
      if (!user || !verifyPassword(currentPassword, user.passwordHash)) {
        throw new AppError(401, 'INVALID_CREDENTIALS', '当前密码不正确。');
      }
      const policy = validatePasswordPolicy(newPassword);
      if (!policy.ok) {
        throw new AppError(400, 'WEAK_PASSWORD', policy.reason ?? '密码不符合安全策略。');
      }

      db.updateUser(user.id, { passwordHash: hashPassword(newPassword) });
      db.revokeUserSessions(user.id);

      const newSession = createSessionCookie(db, user.id, {
        tenantId: user.tenantId,
        ttlMs: config.sessionTtlMs,
        ipAddress: req.ip || req.socket.remoteAddress || undefined,
        userAgent: req.header('user-agent'),
      });
      setSessionCookie(res, newSession.token, {
        secure: isSecureCookie && Boolean(req.secure || req.header('x-forwarded-proto') === 'https'),
        maxAgeMs: config.sessionTtlMs,
      });

      recordRequestAudit(db, req, {
        action: 'auth.change_password',
        resourceType: 'user',
        resourceId: user.id,
        result: 'success',
      });
      res.json({ ok: true, csrfToken: newSession.csrfToken });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
