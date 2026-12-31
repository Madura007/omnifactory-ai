import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { SYSTEM_CODES, type ActionProposal, type SystemCode } from '@omnifactory/shared';
import { getAvailableTools, getToolCatalog, executeTool } from '../src/ai/toolRegistry.js';
import { runCrossSystemReasoning, runSystemCopilot } from '../src/ai/industrialReasoner.js';
import { DEMO_ACCOUNTS, createTestContext, type LoggedInClient, type TestContext } from './helpers/factory.js';

describe('OmniFactory AI Orchestration Engine (hardened regression)', () => {
  let ctx: TestContext;
  let admin: LoggedInClient;

  before(async () => {
    ctx = await createTestContext({ appMode: 'demo' });
    admin = await ctx.loginAs(DEMO_ACCOUNTS.admin.username, DEMO_ACCOUNTS.admin.password);
  });

  after(async () => {
    await ctx.close();
  });

  it('scopes tool registry dynamically from FULL_SUITE to ERP+MES pilot and back', () => {
    const fullTools = getAvailableTools([...SYSTEM_CODES]);
    assert.equal(fullTools.length, 19);

    const pilotSystems: SystemCode[] = ['ERP', 'MES'];
    const pilotCatalog = getToolCatalog(pilotSystems);
    const pilotEnabled = getAvailableTools(pilotSystems);
    const pilotNames = new Set(pilotEnabled.map((t) => t.name));

    assert.ok(pilotNames.has('query_erp_planning'));
    assert.ok(pilotNames.has('query_mes_shopfloor'));
    assert.ok(pilotNames.has('get_governance_boundaries'));
    assert.ok(!pilotNames.has('query_srm_suppliers'));
    assert.ok(!pilotNames.has('query_wms_inventory'));
    assert.ok(!pilotNames.has('query_qms_quality'));

    const disabledSrm = pilotCatalog.find((t) => t.name === 'query_srm_suppliers');
    assert.equal(disabledSrm?.enabled, false);
    assert.equal(disabledSrm?.fallbackOwner, 'ERP');

    const blockedExec = executeTool(ctx.instance.db, 'query_srm_suppliers', {}, pilotSystems);
    assert.equal(blockedExec.ok, false);
  });

  it('produces grounded 100-unit delivery analysis and adapts when systems are disabled', () => {
    const fullRes = runCrossSystemReasoning(
      ctx.instance.db,
      '100台设备月底能否按期交付？请做缺口分析',
      [...SYSTEM_CODES],
    );
    assert.ok(fullRes.content.includes('SO-2026-100'));
    assert.ok(fullRes.content.includes('WO-70'));
    assert.ok(fullRes.reasoningSteps.length >= 4);
    assert.ok(fullRes.proposedCards.length >= 2);

    const reducedRes = runCrossSystemReasoning(
      ctx.instance.db,
      '100台设备月底能否按期交付？请做缺口分析',
      ['ERP', 'MES', 'OMS', 'APS'],
    );
    assert.ok(!reducedRes.usedTools.includes('query_srm_suppliers'));
    assert.ok(!reducedRes.usedTools.includes('query_wms_inventory'));
    assert.ok(reducedRes.content.includes('WMS'));
    assert.ok(reducedRes.content.includes('SRM'));
  });

  it('runs flagship ECN, batch trace, CNC-04 overheat, reconciliation, and governance scenarios', () => {
    const ecn = runCrossSystemReasoning(ctx.instance.db, '分析 ECN B版工程变更影响范围', [...SYSTEM_CODES]);
    assert.ok(ecn.content.includes('WO-70'));

    const trace = runCrossSystemReasoning(ctx.instance.db, '请追溯批次 RM-CTRL-202604A 的影响范围', [...SYSTEM_CODES]);
    assert.ok(trace.content.includes('RM-CTRL-202604A'));
    assert.ok(trace.proposedCards.some((c) => c.actionType === 'hold_batch'));

    const cnc = runCrossSystemReasoning(ctx.instance.db, 'CNC-04过热预警与APS排程瓶颈', [...SYSTEM_CODES]);
    assert.ok(cnc.content.includes('CNC-04'));

    const recon = runCrossSystemReasoning(ctx.instance.db, '检查丢失回执和重复扣账对账', [...SYSTEM_CODES]);
    assert.ok(recon.content.includes('DELIVERED_ACK_LOST'));

    const gov = runCrossSystemReasoning(ctx.instance.db, '当前系统组合职责边界和商业报价', ['ERP', 'MES']);
    assert.ok(gov.content.includes('Source-of-Truth'));
  });

  for (const code of SYSTEM_CODES) {
    it(`runs runSystemCopilot with grounded live data for ${code}`, () => {
      const res = runSystemCopilot(ctx.instance.db, code, [...SYSTEM_CODES], `诊断 ${code} 当前异常`);
      assert.ok(res.content.includes(code));
      assert.ok(res.reasoningSteps.length >= 2);
      assert.ok(res.proposedCards.length >= 1);
    });
  }

  it('serves authenticated /api/v1/ai endpoints and executes server-issued proposals', async () => {
    const capRes = await admin.fetchJson<{ enabledTools: unknown[]; flagshipScenarios: unknown[]; byokEnabled: boolean }>(
      '/api/v1/ai/capabilities',
    );
    assert.equal(capRes.status, 200);
    assert.equal(capRes.data.enabledTools.length, 19);
    assert.ok(capRes.data.flagshipScenarios.length >= 1);

    const chatRes = await admin.fetchJson<{
      content: string;
      mode: string;
      proposals: ActionProposal[];
    }>('/api/v1/ai/chat', {
      method: 'POST',
      body: JSON.stringify({ message: '100台设备月底能否按期交付？', sessionId: 'ai-reg-sess' }),
    });
    assert.equal(chatRes.status, 200);
    assert.equal(chatRes.data.mode, 'builtin_live_data');
    assert.ok(chatRes.data.content.includes('SO-2026-100'));
    assert.ok(chatRes.data.proposals.length >= 1);

    const hist = await admin.fetchJson<{ messages: unknown[] }>('/api/v1/ai/history?sessionId=ai-reg-sess');
    assert.equal(hist.status, 200);
    assert.equal(hist.data.messages.length, 2);

    const del = await admin.fetchJson<{ deleted: number }>('/api/v1/ai/history?sessionId=ai-reg-sess', {
      method: 'DELETE',
    });
    assert.equal(del.status, 200);
    assert.equal(del.data.deleted, 2);

    // Approve & execute one low/medium proposal emitted by chat
    const candidate = chatRes.data.proposals.find((p) => p.riskLevel !== 'high') ?? chatRes.data.proposals[0];
    if (candidate.riskLevel === 'high') {
      // High-risk needs a second approver
      ctx.ensureUser({ username: 'ai-admin2', password: 'AiAdminTwo@123456', role: 'admin' });
      const admin2 = await ctx.loginAs('ai-admin2', 'AiAdminTwo@123456');
      const appRes = await admin2.fetchJson(`/api/v1/ai/proposals/${candidate.id}/approve`, { method: 'POST' });
      assert.equal(appRes.status, 200);
      const execRes = await admin2.fetchJson<{ success: boolean }>('/api/v1/ai/actions/execute', {
        method: 'POST',
        body: JSON.stringify({ cardId: candidate.id }),
      });
      assert.equal(execRes.status, 200);
      assert.equal(execRes.data.success, true);
    } else {
      const appRes = await admin.fetchJson(`/api/v1/ai/proposals/${candidate.id}/approve`, { method: 'POST' });
      assert.equal(appRes.status, 200);
      const execRes = await admin.fetchJson<{ success: boolean }>('/api/v1/ai/actions/execute', {
        method: 'POST',
        body: JSON.stringify({ cardId: candidate.id }),
      });
      assert.equal(execRes.status, 200);
      assert.equal(execRes.data.success, true);
    }

    const copRes = await admin.fetchJson<{ content: string; proposals: ActionProposal[] }>(
      '/api/v1/ai/system-copilot',
      { method: 'POST', body: JSON.stringify({ systemCode: 'MES', prompt: '分析当前工单瓶颈' }) },
    );
    assert.equal(copRes.status, 200);
    assert.ok(copRes.data.content.includes('MES'));
    assert.ok(copRes.data.proposals.length >= 1);
  });
});
