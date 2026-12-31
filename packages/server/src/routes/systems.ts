import { Router } from 'express';
import {
  SYSTEMS,
  SYSTEM_CODES,
  SYSTEM_MAP,
  type SystemCode,
  type SystemRecord,
} from '@omnifactory/shared';
import type { AppDatabase } from '../db/database.js';
import type { EventBus } from '../services/eventBus.js';

function parseSystemCode(raw: string): SystemCode | null {
  const upper = raw.toUpperCase();
  if ((SYSTEM_CODES as string[]).includes(upper)) return upper as SystemCode;
  return null;
}

const STEP_STATUS_FALLBACK: Record<number, string> = {
  0: '草稿待发起',
  1: '已审核准备',
  2: '执行处理中',
  3: '核验确认中',
  4: '已闭环完成',
};

export function createSystemsRouter(db: AppDatabase, eventBus: EventBus): Router {
  const router = Router();

  router.get('/', (_req, res) => {
    const config = db.getTenantConfig();
    const enabledSet = new Set<SystemCode>(config.selectedSystems);
    const items = SYSTEMS.map((def) => {
      const records = db.listRecords(def.code);
      return {
        ...def,
        recordCount: records.length,
        enabled: enabledSet.has(def.code),
      };
    });
    res.json({ systems: items, activeSystems: config.selectedSystems });
  });

  router.get('/:code/records', (req, res) => {
    const code = parseSystemCode(req.params.code);
    if (!code) {
      res.status(404).json({ error: `未知系统代码: ${req.params.code}` });
      return;
    }

    const status = typeof req.query.status === 'string' ? req.query.status : undefined;
    const search = typeof req.query.search === 'string' ? req.query.search : undefined;
    const records = db.listRecords(code, { status, search });
    res.json({ systemCode: code, definition: SYSTEM_MAP[code], records });
  });

  router.post('/:code/records', (req, res) => {
    const code = parseSystemCode(req.params.code);
    if (!code) {
      res.status(404).json({ error: `未知系统代码: ${req.params.code}` });
      return;
    }

    const body = (req.body ?? {}) as Partial<SystemRecord>;
    if (!body.title || typeof body.title !== 'string') {
      res.status(400).json({ error: '缺少必填字段 title' });
      return;
    }

    const recordNo =
      typeof body.recordNo === 'string' && body.recordNo.trim()
        ? body.recordNo.trim()
        : `${code}-${new Date().getUTCFullYear()}-${String(Date.now()).slice(-4)}`;

    const created = db.createRecord({
      systemCode: code,
      recordNo,
      title: body.title.trim(),
      status: body.status?.trim() || SYSTEM_MAP[code].workflowSteps[0] || '已创建',
      stepIndex: typeof body.stepIndex === 'number' ? Math.max(0, Math.min(4, body.stepIndex)) : 0,
      priority: body.priority ?? 'normal',
      owner: body.owner?.trim() || '当前用户',
      dueDate: body.dueDate,
      version: body.version,
      batchNo: body.batchNo,
      quantity: typeof body.quantity === 'number' ? body.quantity : undefined,
      unit: body.unit,
      payload: body.payload && typeof body.payload === 'object' ? body.payload : {},
    });

    res.status(201).json({ record: created });
  });

  router.patch('/:code/records/:id', (req, res) => {
    const code = parseSystemCode(req.params.code);
    if (!code) {
      res.status(404).json({ error: `未知系统代码: ${req.params.code}` });
      return;
    }

    const existing = db.getRecord(req.params.id);
    if (!existing || existing.systemCode !== code) {
      res.status(404).json({ error: `在 ${code} 中未找到单据: ${req.params.id}` });
      return;
    }

    const body = (req.body ?? {}) as Partial<SystemRecord>;
    const updated = db.updateRecord(existing.id, {
      ...(body.recordNo !== undefined ? { recordNo: body.recordNo } : {}),
      ...(body.title !== undefined ? { title: body.title } : {}),
      ...(body.status !== undefined ? { status: body.status } : {}),
      ...(body.stepIndex !== undefined ? { stepIndex: Math.max(0, Math.min(4, body.stepIndex)) } : {}),
      ...(body.priority !== undefined ? { priority: body.priority } : {}),
      ...(body.owner !== undefined ? { owner: body.owner } : {}),
      ...(body.dueDate !== undefined ? { dueDate: body.dueDate } : {}),
      ...(body.version !== undefined ? { version: body.version } : {}),
      ...(body.batchNo !== undefined ? { batchNo: body.batchNo } : {}),
      ...(body.quantity !== undefined ? { quantity: body.quantity } : {}),
      ...(body.unit !== undefined ? { unit: body.unit } : {}),
      ...(body.payload !== undefined ? { payload: body.payload } : {}),
    });

    res.json({ record: updated });
  });

  router.post('/:code/records/:id/advance', (req, res) => {
    const code = parseSystemCode(req.params.code);
    if (!code) {
      res.status(404).json({ error: `未知系统代码: ${req.params.code}` });
      return;
    }

    const existing = db.getRecord(req.params.id);
    if (!existing || existing.systemCode !== code) {
      res.status(404).json({ error: `在 ${code} 中未找到单据: ${req.params.id}` });
      return;
    }

    const def = SYSTEM_MAP[code];
    const maxStep = Math.max(0, Math.min(4, def.workflowSteps.length - 1));
    const nextStep = Math.min(maxStep, existing.stepIndex + 1);
    const stepLabel = def.workflowSteps[nextStep] ?? STEP_STATUS_FALLBACK[nextStep] ?? '已推进';
    const nextStatus =
      nextStep === maxStep ? `已完成(${stepLabel})` : stepLabel;

    const nextPayload = { ...existing.payload };
    if (typeof nextPayload.progressPct === 'number') {
      nextPayload.progressPct = nextStep === maxStep ? 100 : Math.min(95, (nextStep + 1) * 20);
    }
    nextPayload.lastAdvancedAt = new Date().toISOString();
    nextPayload.lastAdvancedStep = stepLabel;

    const updated = db.updateRecord(existing.id, {
      stepIndex: nextStep,
      status: nextStatus,
      payload: nextPayload,
    });

    // Emit idempotent workflow advance event when advancing downstream
    const peer = def.downstream[0]?.peer ?? 'ERP';
    const eventResult = eventBus.emit({
      eventId: `EVT-${code}-ADV-${existing.recordNo}-S${nextStep}`,
      eventType: 'WORKFLOW_STEP_ADVANCED',
      sourceSystem: code,
      targetSystem: peer,
      mode: 'async_event',
      payload: {
        recordNo: existing.recordNo,
        fromStep: existing.stepIndex,
        toStep: nextStep,
        stepName: stepLabel,
      },
    });

    res.json({
      record: updated,
      stepLabel,
      alreadyFinal: existing.stepIndex === maxStep,
      event: eventResult.event,
    });
  });

  router.delete('/:code/records/:id', (req, res) => {
    const code = parseSystemCode(req.params.code);
    if (!code) {
      res.status(404).json({ error: `未知系统代码: ${req.params.code}` });
      return;
    }

    const existing = db.getRecord(req.params.id);
    if (!existing || existing.systemCode !== code) {
      res.status(404).json({ error: `在 ${code} 中未找到单据: ${req.params.id}` });
      return;
    }

    const deleted = db.deleteRecord(existing.id);
    res.json({ deleted, id: existing.id });
  });

  return router;
}
