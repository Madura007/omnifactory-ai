import type { Request } from 'express';
import type { AuditLogEntry, SystemCode } from '@omnifactory/shared';
import type { AppDatabase } from '../db/database.js';
import { redactValue } from '../observability/logger.js';

export interface RecordAuditInput {
  tenantId?: string;
  actorId: string;
  actorName: string;
  actorRole: string;
  actorType: AuditLogEntry['actorType'];
  action: string;
  resourceType: string;
  resourceId: string;
  systemCode?: SystemCode;
  beforeSummary?: Record<string, unknown>;
  afterSummary?: Record<string, unknown>;
  requestId: string;
  ipAddress?: string;
  result: AuditLogEntry['result'];
}

export function recordAudit(db: AppDatabase, input: RecordAuditInput): AuditLogEntry {
  return db.insertAuditLog({
    tenantId: input.tenantId ?? 'default',
    actorId: input.actorId,
    actorName: input.actorName,
    actorRole: input.actorRole,
    actorType: input.actorType,
    action: input.action,
    resourceType: input.resourceType,
    resourceId: input.resourceId,
    systemCode: input.systemCode,
    beforeSummary: input.beforeSummary
      ? (redactValue(input.beforeSummary) as Record<string, unknown>)
      : undefined,
    afterSummary: input.afterSummary
      ? (redactValue(input.afterSummary) as Record<string, unknown>)
      : undefined,
    requestId: input.requestId,
    ipAddress: input.ipAddress,
    result: input.result,
  });
}

export function recordRequestAudit(
  db: AppDatabase,
  req: Request,
  input: Omit<
    RecordAuditInput,
    'tenantId' | 'actorId' | 'actorName' | 'actorRole' | 'actorType' | 'requestId' | 'ipAddress'
  >,
): AuditLogEntry {
  const auth = req.auth;
  return recordAudit(db, {
    tenantId: auth?.tenantId ?? 'default',
    actorId: auth?.userId ?? 'anonymous',
    actorName: auth?.displayName ?? auth?.username ?? 'anonymous',
    actorRole: auth?.role ?? 'unknown',
    actorType: auth?.actorType ?? 'system',
    requestId: req.requestId ?? 'unknown',
    ipAddress: req.ip || req.socket.remoteAddress || undefined,
    ...input,
  });
}
