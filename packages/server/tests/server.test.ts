import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { SYSTEM_CODES } from '@omnifactory/shared';
import { seedDatabase } from '../src/db/seed.js';
import { DEMO_ACCOUNTS, createTestContext, type LoggedInClient, type TestContext } from './helpers/factory.js';

let ctx: TestContext;
let admin: LoggedInClient;

before(async () => {
  ctx = await createTestContext({ appMode: 'demo' });
  admin = await ctx.loginAs(DEMO_ACCOUNTS.admin.username, DEMO_ACCOUNTS.admin.password);
});

after(async () => {
  await ctx.close();
});

describe('OmniFactory Backend Core API (authenticated regression)', () => {
  it('returns healthy status and idempotent seed counts', async () => {
    const { status, data } = await ctx.fetchJson<{ status: string; activeSystemsCount: number }>('/api/health');
    assert.equal(status, 200);
    assert.equal(data.status, 'ok');
    assert.equal(data.activeSystemsCount, 16);

    const beforeCount = Number(
      ctx.instance.db.raw.prepare('SELECT COUNT(*) AS cnt FROM system_records').get()?.cnt ?? 0,
    );
    assert.ok(beforeCount >= 45, `Expected >=45 seeded records, got ${beforeCount}`);

    // Re-running seed must be 100% idempotent
    seedDatabase(ctx.instance.db);
    const afterCount = Number(
      ctx.instance.db.raw.prepare('SELECT COUNT(*) AS cnt FROM system_records').get()?.cnt ?? 0,
    );
    assert.equal(afterCount, beforeCount);
  });

  it('manages workspace config, presets, and dynamic SOT governance', async () => {
    const ws = await admin.fetchJson<{
      config: { selectedSystems: string[]; activePresetId: string };
      governance: { maturityScore: number; sotRules: Array<{ isFallback: boolean }> };
      presets: unknown[];
      systemCount: number;
    }>('/api/v1/workspace');
    assert.equal(ws.status, 200);
    assert.equal(ws.data.systemCount, 16);
    assert.equal(ws.data.presets.length, 9);
    assert.equal(ws.data.governance.sotRules.filter((r) => r.isFallback).length, 0);

    // Switch to STAGE_PILOT -> fallback ownership activates
    const pilot = await admin.fetchJson<{
      config: { activePresetId: string; selectedSystems: string[] };
      governance: { sotRules: Array<{ domainId: string; activeOwner: string; isFallback: boolean }> };
    }>('/api/v1/workspace/preset', {
      method: 'POST',
      body: JSON.stringify({ presetId: 'STAGE_PILOT' }),
    });
    assert.equal(pilot.status, 200);
    assert.equal(pilot.data.config.activePresetId, 'STAGE_PILOT');
    assert.equal(pilot.data.config.selectedSystems.length, 4);
    const mdmRule = pilot.data.governance.sotRules.find((r) => r.domainId === 'master_data');
    assert.equal(mdmRule?.activeOwner, 'ERP');
    assert.equal(mdmRule?.isFallback, true);

    // Custom PUT with invalid code filtered safely
    const custom = await admin.fetchJson<{ systemCount: number; config: { companyName: string } }>(
      '/api/v1/workspace',
      {
        method: 'PUT',
        body: JSON.stringify({
          companyName: '测试精密工厂',
          selectedSystems: ['ERP', 'MES', 'INVALID_CODE'],
          activePresetId: null,
        }),
      },
    );
    assert.equal(custom.status, 200);
    assert.equal(custom.data.systemCount, 2);
    assert.equal(custom.data.config.companyName, '测试精密工厂');

    // Restore FULL_SUITE
    const full = await admin.fetchJson('/api/v1/workspace/preset', {
      method: 'POST',
      body: JSON.stringify({ presetId: 'FULL_SUITE' }),
    });
    assert.equal(full.status, 200);
  });

  it('lists all 16 systems and supports record CRUD + advance + soft delete', async () => {
    const list = await admin.fetchJson<{
      systems: Array<{ code: string; recordCount: number; enabled: boolean }>;
    }>('/api/v1/systems');
    assert.equal(list.status, 200);
    assert.equal(list.data.systems.length, 16);
    assert.ok(list.data.systems.every((s) => s.recordCount >= 2 && s.enabled));

    const mes = await admin.fetchJson<{ records: Array<{ recordNo: string }> }>(
      '/api/v1/systems/MES/records?search=WO-70',
    );
    assert.equal(mes.status, 200);
    assert.ok(mes.data.records.some((r) => r.recordNo === 'WO-70'));

    const created = await admin.fetchJson<{
      record: { id: string; recordNo: string; stepIndex: number; rowVersion: number };
    }>('/api/v1/systems/MES/records', {
      method: 'POST',
      body: JSON.stringify({
        recordNo: 'WO-TEST-99',
        title: '单元测试伺服试制工单',
        owner: '测试班长',
        priority: 'high',
        quantity: 10,
        unit: '台',
        payload: { progressPct: 10 },
      }),
    });
    assert.equal(created.status, 201);
    const id = created.data.record.id;
    assert.equal(created.data.record.stepIndex, 0);

    const patched = await admin.fetchJson<{ record: { title: string; priority: string; rowVersion: number } }>(
      `/api/v1/systems/MES/records/${id}`,
      {
        method: 'PATCH',
        body: JSON.stringify({
          title: '单元测试伺服试制工单-已更新',
          priority: 'critical',
          rowVersion: created.data.record.rowVersion,
        }),
      },
    );
    assert.equal(patched.status, 200);
    assert.equal(patched.data.record.priority, 'critical');

    const adv1 = await admin.fetchJson<{ record: { stepIndex: number }; event: { eventId: string } }>(
      `/api/v1/systems/MES/records/${id}/advance`,
      { method: 'POST', body: JSON.stringify({ rowVersion: patched.data.record.rowVersion }) },
    );
    assert.equal(adv1.status, 200);
    assert.equal(adv1.data.record.stepIndex, 1);
    assert.ok(adv1.data.event.eventId.includes('WO-TEST-99'));

    const del = await admin.fetchJson<{ deleted: boolean; softDeleted: boolean }>(
      `/api/v1/systems/MES/records/${id}`,
      { method: 'DELETE' },
    );
    assert.equal(del.status, 200);
    assert.equal(del.data.deleted, true);
    assert.equal(del.data.softDeleted, true);
  });

  for (const code of SYSTEM_CODES) {
    it(`lists paginated records cleanly for system ${code}`, async () => {
      const res = await admin.fetchJson<{
        systemCode: string;
        records: unknown[];
        pagination: { total: number; limit: number; offset: number };
      }>(`/api/v1/systems/${code}/records?limit=20&offset=0`);
      assert.equal(res.status, 200);
      assert.equal(res.data.systemCode, code);
      assert.ok(res.data.records.length >= 2);
      assert.ok(res.data.pagination.total >= 2);
    });
  }

  it('enforces strict eventId idempotency, lost-ack simulation, and reconciliation', async () => {
    const seededEvents = await admin.fetchJson<{
      events: Array<{ eventId: string; status: string }>;
      summary: { total: number; ackLost: number };
    }>('/api/v1/integration/events');
    assert.equal(seededEvents.status, 200);
    assert.ok(seededEvents.data.summary.total >= 12);
    assert.ok(
      seededEvents.data.events.some(
        (e) => e.eventId === 'EVT-WMS-DEDUCT-WO70-01' && e.status === 'DELIVERED_ACK_LOST',
      ),
    );

    const testEventId = 'EVT-WMS-TEST-IDEMP-01';
    const first = await admin.fetchJson<{
      event: { status: string; voucherNo: string; attemptCount: number };
      deduplicated: boolean;
    }>('/api/v1/integration/events/emit', {
      method: 'POST',
      body: JSON.stringify({
        eventId: testEventId,
        eventType: 'INVENTORY_DEDUCT_POST',
        sourceSystem: 'WMS',
        targetSystem: 'ERP',
        payload: { qty: 10, batchNo: 'RM-CTRL-202604A' },
      }),
    });
    assert.equal(first.status, 201);
    assert.equal(first.data.deduplicated, false);
    const origVoucher = first.data.event.voucherNo;
    assert.ok(origVoucher);

    const dup = await admin.fetchJson<{
      event: { status: string; voucherNo: string; attemptCount: number };
      deduplicated: boolean;
    }>('/api/v1/integration/events/emit', {
      method: 'POST',
      body: JSON.stringify({
        eventId: testEventId,
        eventType: 'INVENTORY_DEDUCT_POST',
        sourceSystem: 'WMS',
        targetSystem: 'ERP',
        payload: { qty: 10, batchNo: 'RM-CTRL-202604A' },
      }),
    });
    assert.equal(dup.status, 200);
    assert.equal(dup.data.deduplicated, true);
    assert.equal(dup.data.event.status, 'DUPLICATE_BLOCKED');
    assert.equal(dup.data.event.voucherNo, origVoucher);

    const sim = await admin.fetchJson<{
      event: { eventId: string; status: string; voucherNo: string };
    }>('/api/v1/integration/simulate-lost-ack', {
      method: 'POST',
      body: JSON.stringify({ eventId: 'EVT-WMS-LOST-TEST-01', qty: 5 }),
    });
    assert.equal(sim.status, 201);
    assert.equal(sim.data.event.status, 'DELIVERED_ACK_LOST');
    const simVoucher = sim.data.event.voucherNo;

    const rec = await admin.fetchJson<{ event: { status: string; voucherNo: string }; action: string }>(
      '/api/v1/integration/events/EVT-WMS-LOST-TEST-01/reconcile',
      { method: 'POST' },
    );
    assert.equal(rec.status, 200);
    assert.equal(rec.data.event.status, 'RECONCILED');
    assert.equal(rec.data.event.voucherNo, simVoucher);
  });

  it('traces forward and backward lineage for RM-CTRL-202604A and SO-2026-100', async () => {
    const fwd = await admin.fetchJson<{
      matchedNodes: Array<{ id: string }>;
      forwardEdges: unknown[];
      stats: { affectedOrders: string[]; affectedWorkOrders: string[]; affectedShipments: string[] };
    }>('/api/v1/integration/trace?q=RM-CTRL-202604A');
    assert.equal(fwd.status, 200);
    assert.ok(fwd.data.matchedNodes.some((n) => n.id === 'RM-CTRL-202604A'));
    assert.ok(fwd.data.forwardEdges.length >= 6);
    assert.ok(fwd.data.stats.affectedWorkOrders.includes('WO-70'));
    assert.ok(fwd.data.stats.affectedShipments.includes('T-30'));
    assert.ok(fwd.data.stats.affectedOrders.includes('SO-2026-100'));

    const bwd = await admin.fetchJson<{
      backwardEdges: unknown[];
      nodes: Array<{ id: string; role: string }>;
    }>('/api/v1/integration/trace?q=SO-2026-100');
    assert.equal(bwd.status, 200);
    assert.ok(bwd.data.backwardEdges.length >= 6);
    assert.ok(bwd.data.nodes.some((n) => n.id === 'RM-CTRL-202604A' && n.role === 'upstream'));
    assert.ok(bwd.data.nodes.some((n) => n.id === 'ECN-2026-019' && n.role === 'upstream'));
  });

  it('computes live KPIs, drilldown, unupdated null state, and blueprint exports', async () => {
    const kpis = await admin.fetchJson<{
      metrics: Array<{ id: string; rawValue: number | null; dataStatus: string; formulaVersion: string }>;
    }>('/api/v1/analytics/kpis');
    assert.equal(kpis.status, 200);
    assert.equal(kpis.data.metrics.length, 6);
    assert.ok(kpis.data.metrics.every((m) => m.dataStatus === 'live' && m.rawValue !== null && Boolean(m.formulaVersion)));

    const drill = await admin.fetchJson<{
      metric: { id: string };
      formula: string;
      sourceRecords: Array<{ recordNo: string }>;
    }>('/api/v1/analytics/kpis/otd/drilldown');
    assert.equal(drill.status, 200);
    assert.equal(drill.data.metric.id, 'otd');
    assert.ok(drill.data.sourceRecords.some((r) => r.recordNo === 'SO-2026-100'));

    // Disable OMS & TMS -> OTD must report unupdated (null)
    await admin.fetchJson('/api/v1/workspace', {
      method: 'PUT',
      body: JSON.stringify({ selectedSystems: ['ERP', 'MES'] }),
    });
    const kpisPartial = await admin.fetchJson<{
      metrics: Array<{ id: string; rawValue: number | null; dataStatus: string }>;
    }>('/api/v1/analytics/kpis');
    const otdPartial = kpisPartial.data.metrics.find((m) => m.id === 'otd');
    assert.equal(otdPartial?.rawValue, null);
    assert.equal(otdPartial?.dataStatus, 'unupdated');

    // Restore FULL_SUITE
    await admin.fetchJson('/api/v1/workspace/preset', {
      method: 'POST',
      body: JSON.stringify({ presetId: 'FULL_SUITE' }),
    });

    const bpJson = await admin.fetchJson<{
      selectedSystems: unknown[];
      governance: { quote: { bundleDiscountPct: number } };
    }>('/api/v1/analytics/blueprint-export?format=json');
    assert.equal(bpJson.status, 200);
    assert.equal(bpJson.data.selectedSystems.length, 16);
    assert.equal(bpJson.data.governance.quote.bundleDiscountPct, 25);

    const bpMdRes = await admin.fetchRaw('/api/v1/analytics/blueprint-export?format=md');
    assert.equal(bpMdRes.status, 200);
    assert.ok(bpMdRes.headers.get('content-type')?.includes('text/markdown'));
    const mdText = await bpMdRes.text();
    assert.ok(mdText.includes('OmniFactory AI'));
    assert.ok(mdText.includes('Source-of-Truth'));
  });
});
