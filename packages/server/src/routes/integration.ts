import { Router } from 'express';
import { SYSTEM_CODES, type IntegrationEvent, type SystemCode } from '@omnifactory/shared';
import type { AppDatabase } from '../db/database.js';
import type { EventBus } from '../services/eventBus.js';
import { traceLineage } from '../services/traceability.js';

function isSystemCode(val: unknown): val is SystemCode {
  return typeof val === 'string' && (SYSTEM_CODES as string[]).includes(val);
}

const VALID_STATUSES: IntegrationEvent['status'][] = [
  'PROCESSED',
  'DELIVERED_ACK_LOST',
  'DUPLICATE_BLOCKED',
  'FAILED',
  'RECONCILED',
];

export function createIntegrationRouter(db: AppDatabase, eventBus: EventBus): Router {
  const router = Router();

  router.get('/events', (req, res) => {
    const statusParam = typeof req.query.status === 'string' ? req.query.status : undefined;
    const sourceParam = typeof req.query.sourceSystem === 'string' ? req.query.sourceSystem.toUpperCase() : undefined;
    const targetParam = typeof req.query.targetSystem === 'string' ? req.query.targetSystem.toUpperCase() : undefined;

    const events = db.listEvents({
      ...(statusParam && VALID_STATUSES.includes(statusParam as IntegrationEvent['status'])
        ? { status: statusParam as IntegrationEvent['status'] }
        : {}),
      ...(isSystemCode(sourceParam) ? { sourceSystem: sourceParam } : {}),
      ...(isSystemCode(targetParam) ? { targetSystem: targetParam } : {}),
    });

    const summary = {
      total: events.length,
      processed: events.filter((e) => e.status === 'PROCESSED').length,
      reconciled: events.filter((e) => e.status === 'RECONCILED').length,
      ackLost: events.filter((e) => e.status === 'DELIVERED_ACK_LOST').length,
      failed: events.filter((e) => e.status === 'FAILED').length,
    };

    res.json({ events, summary });
  });

  router.post('/events/emit', (req, res) => {
    const body = (req.body ?? {}) as {
      eventId?: string;
      eventType?: string;
      sourceSystem?: string;
      targetSystem?: string;
      mode?: IntegrationEvent['mode'];
      payload?: Record<string, unknown>;
      simulateLostAck?: boolean;
    };

    if (!body.eventId || !body.eventType || !body.sourceSystem || !body.targetSystem) {
      res.status(400).json({ error: '缺少必填字段: eventId, eventType, sourceSystem, targetSystem' });
      return;
    }

    const source = body.sourceSystem.toUpperCase();
    const target = body.targetSystem.toUpperCase();
    if (!isSystemCode(source) || !isSystemCode(target)) {
      res.status(400).json({ error: '无效的系统代码 sourceSystem 或 targetSystem' });
      return;
    }

    const result = eventBus.emit({
      eventId: body.eventId.trim(),
      eventType: body.eventType.trim(),
      sourceSystem: source,
      targetSystem: target,
      mode: body.mode,
      payload: body.payload && typeof body.payload === 'object' ? body.payload : {},
      simulateLostAck: Boolean(body.simulateLostAck),
    });

    res.status(result.deduplicated ? 200 : 201).json(result);
  });

  router.post('/events/:eventId/reconcile', (req, res) => {
    const result = eventBus.reconcile(req.params.eventId);
    if (!result.event) {
      res.status(404).json({ error: result.action });
      return;
    }
    res.json(result);
  });

  router.post('/simulate-lost-ack', (req, res) => {
    const body = (req.body ?? {}) as {
      eventId?: string;
      batchNo?: string;
      woNo?: string;
      qty?: number;
    };

    const suffix = String(Date.now()).slice(-4);
    const eventId = body.eventId?.trim() || `EVT-WMS-DEDUCT-SIM-${suffix}`;
    const result = eventBus.emit({
      eventId,
      eventType: 'INVENTORY_DEDUCT_POST',
      sourceSystem: 'WMS',
      targetSystem: 'ERP',
      mode: 'async_event',
      simulateLostAck: true,
      payload: {
        wo: body.woNo ?? 'WO-70',
        batchNo: body.batchNo ?? 'RM-CTRL-202604A',
        qty: body.qty ?? 10,
        bin: 'B-02-01',
        simulatedScenario: '图56 扣库后回执超时丢失演练',
      },
    });

    res.status(201).json(result);
  });

  router.get('/trace', (req, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q : '';
    const trace = traceLineage(db, q);
    res.json(trace);
  });

  return router;
}
