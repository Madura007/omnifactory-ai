import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import http from 'node:http';
import { SYSTEM_CODES, type AiActionCard, type SystemCode } from '@omnifactory/shared';
import { createDatabase, type AppDatabase } from '../src/db/database.js';
import { seedDatabase } from '../src/db/seed.js';
import { createEventBus, type EventBus } from '../src/services/eventBus.js';
import { getAvailableTools, getToolCatalog, executeTool } from '../src/ai/toolRegistry.js';
import { runCrossSystemReasoning, runSystemCopilot } from '../src/ai/industrialReasoner.js';
import { executeActionCard } from '../src/ai/actionExecutor.js';
import { maskApiKey, isMaskedApiKeyPlaceholder } from '../src/ai/llmClient.js';
import { createAiRouter } from '../src/routes/ai.js';

function startTestServer(db: AppDatabase, eventBus: EventBus): Promise<{
  baseUrl: string;
  close: () => Promise<void>;
}> {
  const app = express();
  app.use(express.json());
  app.use('/api/ai', createAiRouter(db, eventBus));

  return new Promise((resolve) => {
    const server = http.createServer(app);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      assert.ok(addr && typeof addr === 'object');
      resolve({
        baseUrl: `http://127.0.0.1:${addr.port}`,
        close: () => new Promise<void>((res, rej) => server.close((err) => (err ? rej(err) : res()))),
      });
    });
  });
}

describe('OmniFactory AI Orchestration Engine', () => {
  let db: AppDatabase;
  let eventBus: EventBus;

  beforeEach(() => {
    db = createDatabase(':memory:');
    seedDatabase(db);
    eventBus = createEventBus(db);
  });

  afterEach(() => {
    db.close();
  });

  it('scopes tool registry dynamically from FULL_SUITE to ERP+MES pilot and back', () => {
    const fullTools = getAvailableTools([...SYSTEM_CODES]);
    const fullNames = new Set(fullTools.map((t) => t.name));
    assert.equal(fullTools.length, 19, 'Expected 16 domain tools + 3 governance tools');
    assert.ok(fullNames.has('query_srm_suppliers'));
    assert.ok(fullNames.has('query_wms_inventory'));
    assert.ok(fullNames.has('trace_batch_lineage'));
    assert.ok(fullNames.has('check_event_reconciliation'));

    const pilotSystems: SystemCode[] = ['ERP', 'MES'];
    const pilotCatalog = getToolCatalog(pilotSystems);
    const pilotEnabled = getAvailableTools(pilotSystems);
    const pilotEnabledNames = new Set(pilotEnabled.map((t) => t.name));

    assert.ok(pilotEnabledNames.has('query_erp_planning'));
    assert.ok(pilotEnabledNames.has('query_mes_shopfloor'));
    assert.ok(pilotEnabledNames.has('get_governance_boundaries'));
    assert.ok(pilotEnabledNames.has('trace_batch_lineage'));
    assert.ok(pilotEnabledNames.has('check_event_reconciliation'));
    assert.ok(!pilotEnabledNames.has('query_srm_suppliers'), 'SRM tool must be excluded when SRM disabled');
    assert.ok(!pilotEnabledNames.has('query_wms_inventory'), 'WMS tool must be excluded when WMS disabled');
    assert.ok(!pilotEnabledNames.has('query_qms_quality'), 'QMS tool must be excluded when QMS disabled');

    const disabledSrm = pilotCatalog.find((t) => t.name === 'query_srm_suppliers');
    assert.equal(disabledSrm?.enabled, false);
    assert.equal(disabledSrm?.fallbackOwner, 'ERP');

    const blockedExec = executeTool(db, 'query_srm_suppliers', {}, pilotSystems);
    assert.equal(blockedExec.ok, false);

    // Restore FULL_SUITE
    const restored = getAvailableTools([...SYSTEM_CODES]);
    assert.equal(restored.length, 19);
  });

  it('produces accurate 100-unit delivery analysis with live DB IDs and adapts when systems disabled', () => {
    const fullRes = runCrossSystemReasoning(
      db,
      '100台设备月底能否按期交付？请做缺口分析',
      [...SYSTEM_CODES],
    );

    assert.ok(fullRes.content.includes('SO-2026-100'));
    assert.ok(fullRes.content.includes('WO-70'));
    assert.ok(fullRes.content.includes('30'));
    assert.ok(fullRes.content.includes('5'));
    assert.ok(fullRes.content.includes('50'));
    assert.ok(fullRes.content.includes('20'));
    assert.ok(fullRes.reasoningSteps.length >= 4);
    assert.ok(fullRes.actionCards.length >= 2);
    assert.ok(fullRes.usedTools.includes('query_wms_inventory'));
    assert.ok(fullRes.usedTools.includes('query_srm_suppliers'));

    // Disable SRM, WMS, QMS
    const reducedSystems: SystemCode[] = ['ERP', 'MES', 'OMS', 'APS'];
    const reducedRes = runCrossSystemReasoning(
      db,
      '100台设备月底能否按期交付？请做缺口分析',
      reducedSystems,
    );

    assert.ok(!reducedRes.usedTools.includes('query_srm_suppliers'));
    assert.ok(!reducedRes.usedTools.includes('query_wms_inventory'));
    assert.ok(!reducedRes.usedTools.includes('query_qms_quality'));
    assert.ok(reducedRes.content.includes('未启用 WMS'));
    assert.ok(reducedRes.content.includes('未启用 QMS'));
    assert.ok(reducedRes.content.includes('未启用 SRM'));
    assert.ok(reducedRes.content.includes('ERP'));
  });

  it('runs flagship ECN, batch lineage trace, CNC-04 overheat, reconciliation, and governance scenarios', () => {
    const ecn = runCrossSystemReasoning(db, '分析 ECN B版工程变更影响范围', [...SYSTEM_CODES]);
    assert.ok(ecn.content.includes('WO-70'));
    assert.ok(ecn.content.includes('30'));
    assert.ok(ecn.actionCards.length >= 1);

    const trace = runCrossSystemReasoning(db, '请追溯批次 RM-CTRL-202604A 的影响范围', [...SYSTEM_CODES]);
    assert.ok(trace.content.includes('RM-CTRL-202604A'));
    assert.ok(trace.content.includes('WO-70'));
    assert.ok(trace.actionCards.some((c) => c.actionType === 'hold_batch'));
    assert.ok(trace.actionCards.some((c) => c.actionType === 'create_capa'));

    const cnc = runCrossSystemReasoning(db, 'CNC-04过热预警与APS排程瓶颈', [...SYSTEM_CODES]);
    assert.ok(cnc.content.includes('CNC-04'));
    assert.ok(cnc.actionCards.some((c) => c.actionType === 'reschedule_wo'));

    const recon = runCrossSystemReasoning(db, '检查丢失回执和重复扣账对账', [...SYSTEM_CODES]);
    assert.ok(recon.content.includes('DELIVERED_ACK_LOST'));
    assert.ok(recon.actionCards.some((c) => c.actionType === 'reconcile_event'));

    const gov = runCrossSystemReasoning(db, '当前系统组合职责边界和商业报价', ['ERP', 'MES']);
    assert.ok(gov.content.includes('Source-of-Truth'));
    assert.ok(gov.content.includes('Starter'));
  });

  it('runs runSystemCopilot with grounded live data for ALL 16 systems', () => {
    for (const code of SYSTEM_CODES) {
      const res = runSystemCopilot(db, code, [...SYSTEM_CODES], `诊断 ${code} 当前异常`);
      assert.ok(res.content.includes(code), `${code} copilot response should mention ${code}`);
      assert.ok(res.reasoningSteps.length >= 2, `${code} copilot should include reasoning steps`);
      assert.ok(res.actionCards.length >= 1, `${code} copilot should propose at least 1 action card`);
    }
  });

  it('executes action cards transactionally and records idempotent integration events', () => {
    const beforeEvents = db.listEvents().length;

    // 1. create_capa
    const capaCard: AiActionCard = {
      id: 'test-capa-1',
      title: '测试 CAPA 创建',
      description: 'CNC-04 温升偏差专项整改',
      targetSystem: 'QMS',
      actionType: 'create_capa',
      riskLevel: 'medium',
      payload: {
        recordNo: 'CAPA-TEST-99',
        title: 'CNC-04 温升整改 CAPA',
        batchNo: 'RM-CTRL-202604A',
      },
    };
    const capaRes = executeActionCard(db, eventBus, capaCard);
    assert.equal(capaRes.success, true);
    assert.equal(capaRes.createdRecord?.recordNo, 'CAPA-TEST-99');
    assert.equal(capaRes.event?.eventType, 'CAPA_CREATED');
    assert.ok(db.listRecords('QMS').some((r) => r.recordNo === 'CAPA-TEST-99'));

    // 2. release_batch
    const holdRec = db.listRecords('QMS').find((r) => /FQC-HOLD-5/i.test(r.recordNo));
    assert.ok(holdRec, 'Seeded QMS hold record FQC-HOLD-5 should exist');
    const relRes = executeActionCard(db, eventBus, {
      id: 'test-rel-1',
      title: '放行 5 台待检批次',
      description: '复检合格放行',
      targetSystem: 'QMS',
      actionType: 'release_batch',
      riskLevel: 'medium',
      payload: { recordId: holdRec.id, recordNo: holdRec.recordNo },
    });
    assert.equal(relRes.success, true);
    assert.equal(relRes.updatedRecord?.status, 'RELEASED_PASS');
    assert.equal(relRes.event?.eventType, 'BATCH_RELEASE');

    // 3. reconcile_event
    const lostEvt = db.listEvents({ status: 'DELIVERED_ACK_LOST' })[0];
    assert.ok(lostEvt, 'Seeded DELIVERED_ACK_LOST event should exist');
    const recRes = executeActionCard(db, eventBus, {
      id: 'test-recon-1',
      title: '对账核销',
      description: '核销丢失回执',
      targetSystem: 'WMS',
      actionType: 'reconcile_event',
      riskLevel: 'low',
      payload: { eventId: lostEvt.eventId },
    });
    assert.equal(recRes.success, true);
    assert.equal(recRes.event?.status, 'RECONCILED');
    assert.equal(db.getEventByEventId(lostEvt.eventId)?.status, 'RECONCILED');

    assert.ok(db.listEvents().length >= beforeEvents + 2);
  });

  it('masks API keys and serves all /api/ai HTTP endpoints cleanly', async () => {
    assert.equal(maskApiKey('sk-super-secret-123456'), 'sk-****');
    assert.equal(maskApiKey(''), '');
    assert.equal(isMaskedApiKeyPlaceholder('sk-****'), true);
    assert.equal(isMaskedApiKeyPlaceholder('sk-real-key-abc'), false);

    const srv = await startTestServer(db, eventBus);
    try {
      // Capabilities
      const capRes = await fetch(`${srv.baseUrl}/api/ai/capabilities`);
      assert.equal(capRes.status, 200);
      const cap = (await capRes.json()) as { enabledTools: unknown[]; flagshipScenarios: unknown[] };
      assert.equal(cap.enabledTools.length, 19);
      assert.equal(cap.flagshipScenarios.length, 6);

      // Save settings with key, verify masked in GET and preserved on placeholder PUT
      const putRes = await fetch(`${srv.baseUrl}/api/ai/settings`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          provider: 'openai_compatible',
          baseUrl: 'https://example.invalid/v1',
          apiKey: 'sk-very-secret-test-key',
          model: 'gpt-4o-mini',
        }),
      });
      const putJson = (await putRes.json()) as { apiKeyMasked: string; configured: boolean };
      assert.equal(putJson.apiKeyMasked, 'sk-****');
      assert.equal(putJson.configured, true);
      assert.ok(!JSON.stringify(putJson).includes('sk-very-secret-test-key'));

      const putPlaceholder = await fetch(`${srv.baseUrl}/api/ai/settings`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          provider: 'openai_compatible',
          baseUrl: 'https://example.invalid/v1',
          apiKey: 'sk-****',
          model: 'gpt-4o-mini',
        }),
      });
      assert.equal(putPlaceholder.status, 200);
      assert.equal(db.getTenantConfig().aiSettings?.apiKey, 'sk-very-secret-test-key');

      // Switch back to builtin for deterministic chat test
      await fetch(`${srv.baseUrl}/api/ai/settings`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ provider: 'builtin' }),
      });

      // Chat endpoint
      const chatRes = await fetch(`${srv.baseUrl}/api/ai/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: '100台设备月底能否按期交付？', sessionId: 'test-sess' }),
      });
      assert.equal(chatRes.status, 200);
      const chatMsg = (await chatRes.json()) as { content: string; mode: string; actionCards: AiActionCard[] };
      assert.equal(chatMsg.mode, 'builtin_live_data');
      assert.ok(chatMsg.content.includes('SO-2026-100'));
      assert.ok(chatMsg.actionCards.length >= 1);

      // History + delete
      const histRes = await fetch(`${srv.baseUrl}/api/ai/history?sessionId=test-sess`);
      const histJson = (await histRes.json()) as { messages: unknown[] };
      assert.equal(histJson.messages.length, 2);

      const delRes = await fetch(`${srv.baseUrl}/api/ai/history?sessionId=test-sess`, { method: 'DELETE' });
      const delJson = (await delRes.json()) as { deleted: number };
      assert.equal(delJson.deleted, 2);

      // System copilot endpoint
      const copRes = await fetch(`${srv.baseUrl}/api/ai/system-copilot`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ systemCode: 'MES', prompt: '分析当前工单瓶颈' }),
      });
      assert.equal(copRes.status, 200);
      const copMsg = (await copRes.json()) as { content: string; actionCards: AiActionCard[] };
      assert.ok(copMsg.content.includes('MES'));
      assert.ok(copMsg.actionCards.length >= 1);

      // Execute action endpoint
      const execRes = await fetch(`${srv.baseUrl}/api/ai/actions/execute`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ card: copMsg.actionCards[0] }),
      });
      assert.equal(execRes.status, 200);
      const execJson = (await execRes.json()) as { success: boolean };
      assert.equal(execJson.success, true);
    } finally {
      await srv.close();
    }
  });
});
