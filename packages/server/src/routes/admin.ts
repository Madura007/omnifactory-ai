import crypto from 'node:crypto';
import fs from 'node:fs';
import { Router } from 'express';
import type { AuditLogEntry, UserRole } from '@omnifactory/shared';
import type { AppConfig } from '../config/env.js';
import type { AppDatabase } from '../db/database.js';
import { hashPassword, validatePasswordPolicy } from '../auth/password.js';
import { hashServiceKey } from '../auth/session.js';
import { LATEST_SCHEMA_VERSION } from '../db/migrations.js';
import { requireRole } from '../middleware/authMiddleware.js';
import { AppError } from '../middleware/errorHandler.js';
import { metrics } from '../observability/metrics.js';
import { recordRequestAudit } from '../services/auditService.js';

const VALID_ROLES = new Set<UserRole>(['admin', 'planner', 'supervisor', 'viewer']);
const VALID_STATUSES = new Set(['active', 'disabled', 'locked']);

function generateServiceKey(): { fullKey: string; keyPrefix: string; keyHash: string } {
  const fullKey = `of_sa_${crypto.randomBytes(24).toString('base64url')}`;
  return {
    fullKey,
    keyPrefix: fullKey.slice(0, 12),
    keyHash: hashServiceKey(fullKey),
  };
}

function escapeCsvCell(v: unknown): string {
  const s = v === undefined || v === null ? '' : String(v);
  if (/[",\n\r]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export function createAdminRouter(db: AppDatabase, config: AppConfig): Router {
  const router = Router();
  router.use(requireRole('admin'));

  // ── Users ──
  router.get('/users', (req, res) => {
    const users = db.listUsers(req.auth?.tenantId ?? 'default');
    res.json({ users });
  });

  router.post('/users', (req, res, next) => {
    try {
      const body = (req.body ?? {}) as {
        username?: string;
        displayName?: string;
        password?: string;
        role?: UserRole;
      };
      const username = typeof body.username === 'string' ? body.username.trim() : '';
      const displayName = typeof body.displayName === 'string' ? body.displayName.trim() : username;
      const password = typeof body.password === 'string' ? body.password : '';
      const role = body.role && VALID_ROLES.has(body.role) ? body.role : 'viewer';

      if (!username || username.length < 2) {
        throw new AppError(400, 'VALIDATION_ERROR', '用户名至少 2 个字符。');
      }
      const policy = validatePasswordPolicy(password);
      if (!policy.ok) {
        throw new AppError(400, 'WEAK_PASSWORD', policy.reason ?? '密码不符合策略。');
      }

      const created = db.createUser({
        tenantId: req.auth?.tenantId ?? 'default',
        username,
        displayName,
        passwordHash: hashPassword(password),
        role,
        status: 'active',
      });
      recordRequestAudit(db, req, {
        action: 'admin.user.create',
        resourceType: 'user',
        resourceId: created.id,
        afterSummary: { username: created.username, role: created.role },
        result: 'success',
      });
      res.status(201).json({ user: created });
    } catch (err) {
      next(err);
    }
  });

  router.patch('/users/:id', (req, res, next) => {
    try {
      const existing = db.getUserById(req.params.id);
      if (!existing) {
        throw new AppError(404, 'USER_NOT_FOUND', `未找到用户: ${req.params.id}`);
      }
      const body = (req.body ?? {}) as {
        displayName?: string;
        role?: UserRole;
        status?: 'active' | 'disabled' | 'locked';
        password?: string;
        unlock?: boolean;
      };

      const patch: Parameters<AppDatabase['updateUser']>[1] = {};
      if (typeof body.displayName === 'string' && body.displayName.trim()) {
        patch.displayName = body.displayName.trim();
      }
      if (body.role && VALID_ROLES.has(body.role)) {
        patch.role = body.role;
      }
      if (body.status && VALID_STATUSES.has(body.status)) {
        patch.status = body.status;
      }
      if (body.unlock) {
        patch.status = 'active';
        patch.failedAttempts = 0;
        patch.lockedUntil = null;
      }
      if (typeof body.password === 'string' && body.password.length > 0) {
        const policy = validatePasswordPolicy(body.password);
        if (!policy.ok) {
          throw new AppError(400, 'WEAK_PASSWORD', policy.reason ?? '密码不符合策略。');
        }
        patch.passwordHash = hashPassword(body.password);
      }

      const updated = db.updateUser(existing.id, patch);
      if (patch.status === 'disabled' || patch.passwordHash) {
        db.revokeUserSessions(existing.id);
      }
      recordRequestAudit(db, req, {
        action: 'admin.user.update',
        resourceType: 'user',
        resourceId: existing.id,
        beforeSummary: { role: existing.role, status: existing.status },
        afterSummary: { role: updated?.role, status: updated?.status },
        result: 'success',
      });
      res.json({ user: updated });
    } catch (err) {
      next(err);
    }
  });

  // ── Audit Logs (read-only + export) ──
  router.get('/audit', (req, res) => {
    const format = typeof req.query.format === 'string' ? req.query.format.toLowerCase() : 'json';
    const limit = req.query.limit ? Number(req.query.limit) : 50;
    const offset = req.query.offset ? Number(req.query.offset) : 0;

    const result = db.listAuditLogs({
      tenantId: req.auth?.tenantId ?? 'default',
      action: typeof req.query.action === 'string' ? req.query.action : undefined,
      actorId: typeof req.query.actorId === 'string' ? req.query.actorId : undefined,
      resourceType: typeof req.query.resourceType === 'string' ? req.query.resourceType : undefined,
      result:
        req.query.result === 'success' || req.query.result === 'denied' || req.query.result === 'failed'
          ? (req.query.result as AuditLogEntry['result'])
          : undefined,
      from: typeof req.query.from === 'string' ? req.query.from : undefined,
      to: typeof req.query.to === 'string' ? req.query.to : undefined,
      limit: Number.isFinite(limit) ? limit : 50,
      offset: Number.isFinite(offset) ? offset : 0,
    });

    if (format === 'csv') {
      const header = [
        'createdAt',
        'actorName',
        'actorRole',
        'actorType',
        'action',
        'resourceType',
        'resourceId',
        'systemCode',
        'result',
        'requestId',
      ];
      const rows = result.items.map((a) =>
        [
          a.createdAt,
          a.actorName,
          a.actorRole,
          a.actorType,
          a.action,
          a.resourceType,
          a.resourceId,
          a.systemCode ?? '',
          a.result,
          a.requestId,
        ]
          .map(escapeCsvCell)
          .join(','),
      );
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="audit-logs.csv"');
      res.send([header.join(','), ...rows].join('\n'));
      return;
    }

    res.json({ logs: result.items, pagination: result.pagination });
  });

  // ── Feature Flags ──
  router.get('/feature-flags', (_req, res) => {
    res.json({ flags: db.listFeatureFlags() });
  });

  router.put('/feature-flags/:key', (req, res, next) => {
    try {
      const key = req.params.key.trim();
      const body = (req.body ?? {}) as { enabled?: boolean; description?: string };
      if (typeof body.enabled !== 'boolean') {
        throw new AppError(400, 'VALIDATION_ERROR', '缺少布尔字段 enabled。');
      }
      const before = db.getFeatureFlag(key);
      const updated = db.setFeatureFlag(
        key,
        body.enabled,
        req.auth?.displayName ?? req.auth?.username,
        body.description,
      );
      recordRequestAudit(db, req, {
        action: 'admin.feature_flag.update',
        resourceType: 'feature_flag',
        resourceId: key,
        beforeSummary: before ? { enabled: before.enabled } : undefined,
        afterSummary: { enabled: updated.enabled },
        result: 'success',
      });
      res.json({ flag: updated });
    } catch (err) {
      next(err);
    }
  });

  // ── Service Accounts ──
  router.get('/service-accounts', (req, res) => {
    res.json({ serviceAccounts: db.listServiceAccounts(req.auth?.tenantId ?? 'default') });
  });

  router.post('/service-accounts', (req, res, next) => {
    try {
      const body = (req.body ?? {}) as {
        name?: string;
        role?: UserRole;
        scopes?: string[];
        expiresAt?: string;
      };
      const name = typeof body.name === 'string' ? body.name.trim() : '';
      if (!name) {
        throw new AppError(400, 'VALIDATION_ERROR', '服务账号名称 name 不能为空。');
      }
      const role = body.role && VALID_ROLES.has(body.role) ? body.role : 'planner';
      const scopes = Array.isArray(body.scopes)
        ? body.scopes.filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
        : ['integration:inbound'];

      const { fullKey, keyPrefix, keyHash } = generateServiceKey();
      const created = db.createServiceAccount({
        tenantId: req.auth?.tenantId ?? 'default',
        name,
        role,
        scopes,
        keyPrefix,
        keyHash,
        expiresAt: body.expiresAt,
      });

      recordRequestAudit(db, req, {
        action: 'admin.service_account.create',
        resourceType: 'service_account',
        resourceId: created.id,
        afterSummary: { name, role, scopes, keyPrefix },
        result: 'success',
      });

      // Return plaintext key ONCE at creation
      res.status(201).json({ serviceAccount: created, apiKey: fullKey });
    } catch (err) {
      next(err);
    }
  });

  router.post('/service-accounts/:id/revoke', (req, res, next) => {
    try {
      const updated = db.updateServiceAccount(req.params.id, { status: 'revoked' });
      if (!updated) {
        throw new AppError(404, 'SERVICE_ACCOUNT_NOT_FOUND', `未找到服务账号: ${req.params.id}`);
      }
      recordRequestAudit(db, req, {
        action: 'admin.service_account.revoke',
        resourceType: 'service_account',
        resourceId: updated.id,
        result: 'success',
      });
      res.json({ serviceAccount: updated });
    } catch (err) {
      next(err);
    }
  });

  router.post('/service-accounts/:id/rotate', (req, res, next) => {
    try {
      const { fullKey, keyPrefix, keyHash } = generateServiceKey();
      const updated = db.updateServiceAccount(req.params.id, {
        status: 'active',
        keyPrefix,
        keyHash,
      });
      if (!updated) {
        throw new AppError(404, 'SERVICE_ACCOUNT_NOT_FOUND', `未找到服务账号: ${req.params.id}`);
      }
      recordRequestAudit(db, req, {
        action: 'admin.service_account.rotate',
        resourceType: 'service_account',
        resourceId: updated.id,
        afterSummary: { keyPrefix },
        result: 'success',
      });
      res.json({ serviceAccount: updated, apiKey: fullKey });
    } catch (err) {
      next(err);
    }
  });

  // ── System Status ──
  router.get('/system-status', (_req, res) => {
    const readiness = db.isReady();
    let dbSizeBytes = 0;
    if (db.dbPath !== ':memory:' && fs.existsSync(db.dbPath)) {
      dbSizeBytes = fs.statSync(db.dbPath).size;
    }

    const outbox = db.listOutboxJobs({ limit: 200 });
    const outboxStats = {
      total: outbox.pagination.total,
      pending: outbox.items.filter((j) => j.status === 'PENDING').length,
      retryScheduled: outbox.items.filter((j) => j.status === 'RETRY_SCHEDULED').length,
      deadLetter: outbox.items.filter((j) => j.status === 'DEAD_LETTER').length,
      delivered: outbox.items.filter((j) => j.status === 'DELIVERED').length,
    };

    res.json({
      service: 'omnifactory-server',
      version: process.env.npm_package_version ?? '1.0.0',
      nodeVersion: process.versions.node,
      appMode: config.appMode,
      schemaVersion: readiness.schemaVersion,
      latestSchemaVersion: LATEST_SCHEMA_VERSION,
      dbSizeBytes,
      uptimeSec: Math.round(process.uptime()),
      eventLoopLagMs: metrics.getEventLoopLagMs(),
      outboxStats,
      aiUsageToday: db.countAiUsageToday(),
      aiDailyQuota: config.llmDailyQuota,
      featureFlags: db.listFeatureFlags(),
      recentTelemetryErrors: db.listTelemetryErrors(10),
    });
  });

  return router;
}
