import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, describe, it } from 'node:test';
import { createApp, type AppInstance } from '../src/app.js';
import { seedDatabase } from '../src/db/seed.js';

let instance: AppInstance;
let server: http.Server;
let baseUrl: string;

before(async () => {
  instance = createApp(':memory:');
  await new Promise<void>((resolve) => {
    server = instance.app.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (addr && typeof addr === 'object') {
        baseUrl = `http://127.0.0.1:${addr.port}`;
      }
      resolve();
    });
  });
});

after(async () => {
  await new Promise<void>((resolve, reject) => {
    server.close((err) => (err ? reject(err) : resolve()));
  });
  instance.db.close();
});

async function reqJson<T = Record<string, unknown>>(
  path: string,
  init?: RequestInit,
): Promise<{ status: number; data: T }> {
  const res = await fetch(`${baseUrl}${path}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
  });
  const data = (await res.json()) as T;
  return { status: res.status, data };
}

describe('OmniFactory Backend Core API', () => {
  it('returns healthy status and idempotent seed counts', async () => {
    const { status, data } = await reqJson<{ status: string; activeSystemsCount: number }>('/api/health');
    assert.equal(status, 200);
    assert.equal(data.status, 'ok');
    assert.equal(data.activeSystemsCount, 16);

    const beforeCount = Number(
      instance.db.raw.prepare('SELECT COUNT(*) AS cnt FROM system_records').get()?.cnt ?? 0,
    );
    assert.ok(beforeCount >= 45, `Expected >=45 seeded records, got ${beforeCount}`);

    // Re-running seed must be 100% idempotent
    seedDatabase(instance.db);
    const afterCount = Number(
      instance.db.raw.prepare('SELECT COUNT(*) AS cnt FROM system_records').get()?.cnt ?? 0,
    );
    assert.equal(afterCount, beforeCount);
  });

  it('manages workspace config, presets, and dynamic SOT governance', async () => {
    const ws = await reqJson<{
      config: { selectedSystems: string[]; activePresetId: string };
      governance: { maturityScore: number; sotRules: Array<{ isFallback: boolean }> };
      presets: unknown[];
      systemCount: number;
    }>('/api/workspace');
    assert.equal(ws.status, 200);
    assert.equal(ws.data.systemCount, 16);
    assert.equal(ws.data.presets.length, 9);
    assert.equal(ws.data.governance.sotRules.filter((r) => r.isFallback).length, 0);

    // Switch to STAGE_PILOT -> fallback ownership activates
    const pilot = await reqJson<{
      config: { activePresetId: string; selectedSystems: string[] };
      governance: { sotRules: Array<{ domainId: string; activeOwner: string; isFallback: boolean }> };
    }>('/api/workspace/preset', {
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
    const custom = await reqJson<{ systemCount: number; config: { companyName: string } }>(
      '/api/workspace',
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

    // Restore FULL_SUITE for downstream tests
    const full = await reqJson('/api/workspace/preset', {
      method: 'POST',
      body: JSON.stringify({ presetId: 'FULL_SUITE' }),
    });
    assert.equal(full.status, 200);
  });

  it('lists all 16 systems and supports record CRUD + advance workflow', async () => {
    const list = await reqJson<{
      systems: Array<{ code: string; recordCount: number; enabled: boolean }>;
    }>('/api/systems');
    assert.equal(list.status, 200);
    assert.equal(list.data.systems.length, 16);
    assert.ok(list.data.systems.every((s) => s.recordCount >= 2 && s.enabled));

    // Verify canonical seeded records
    const mes = await reqJson<{ records: Array<{ recordNo: string }> }>('/api/systems/MES/records?search=WO-70');
    assert.equal(mes.status, 200);
    assert.ok(mes.data.records.some((r) => r.recordNo === 'WO-70'));

    // Create record
    const created = await reqJson<{
      record: { id: string; recordNo: string; stepIndex: number; status: string };
    }>('/api/systems/MES/records', {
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

    // Patch record
    const patched = await reqJson<{ record: { title: string; priority: string } }>(
      `/api/systems/MES/records/${id}`,
      {
        method: 'PATCH',
        body: JSON.stringify({ title: '单元测试伺服试制工单-已更新', priority: 'critical' }),
      },
    );
    assert.equal(patched.status, 200);
    assert.equal(patched.data.record.priority, 'critical');

    // Advance stepIndex 0 -> 1 -> 2
    const adv1 = await reqJson<{ record: { stepIndex: number }; event: { eventId: string } }>(
      `/api/systems/MES/records/${id}/advance`,
      { method: 'POST' },
    );
    assert.equal(adv1.status, 200);
    assert.equal(adv1.data.record.stepIndex, 1);
    assert.ok(adv1.data.event.eventId.includes('WO-TEST-99'));

    // Delete record
    const del = await reqJson<{ deleted: boolean }>(`/api/systems/MES/records/${id}`, {
      method: 'DELETE',
    });
    assert.equal(del.status, 200);
    assert.equal(del.data.deleted, true);
  });

  it('enforces strict eventId idempotency, lost-ack simulation, and Diagram 56 reconciliation', async () => {
    const seededEvents = await reqJson<{
      events: Array<{ eventId: string; status: string }>;
      summary: { total: number; ackLost: number };
    }>('/api/integration/events');
    assert.equal(seededEvents.status, 200);
    assert.ok(seededEvents.data.summary.total >= 12);
    assert.ok(
      seededEvents.data.events.some(
        (e) => e.eventId === 'EVT-WMS-DEDUCT-WO70-01' && e.status === 'DELIVERED_ACK_LOST',
      ),
    );

    // Emit fresh event
    const testEventId = 'EVT-WMS-TEST-IDEMP-01';
    const first = await reqJson<{
      event: { status: string; voucherNo: string; attemptCount: number };
      deduplicated: boolean;
    }>('/api/integration/events/emit', {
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
    assert.equal(first.data.event.status, 'PROCESSED');
    const origVoucher = first.data.event.voucherNo;
    assert.ok(origVoucher);

    // Re-emit identical eventId -> blocked, voucher preserved
    const dup = await reqJson<{
      event: { status: string; voucherNo: string; attemptCount: number };
      deduplicated: boolean;
    }>('/api/integration/events/emit', {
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
    assert.equal(dup.data.event.attemptCount, 2);

    // Simulate lost ack
    const sim = await reqJson<{
      event: { eventId: string; status: string; voucherNo: string };
    }>('/api/integration/simulate-lost-ack', {
      method: 'POST',
      body: JSON.stringify({ eventId: 'EVT-WMS-LOST-TEST-01', qty: 5 }),
    });
    assert.equal(sim.status, 201);
    assert.equal(sim.data.event.status, 'DELIVERED_ACK_LOST');
    const simVoucher = sim.data.event.voucherNo;

    // Re-emitting lost-ack event must NOT double-post
    const reEmitLost = await reqJson<{ deduplicated: boolean; event: { voucherNo: string } }>(
      '/api/integration/events/emit',
      {
        method: 'POST',
        body: JSON.stringify({
          eventId: 'EVT-WMS-LOST-TEST-01',
          eventType: 'INVENTORY_DEDUCT_POST',
          sourceSystem: 'WMS',
          targetSystem: 'ERP',
          payload: { qty: 5 },
        }),
      },
    );
    assert.equal(reEmitLost.data.deduplicated, true);
    assert.equal(reEmitLost.data.event.voucherNo, simVoucher);

    // Reconcile transitions DELIVERED_ACK_LOST -> RECONCILED keeping same voucher
    const rec = await reqJson<{
      event: { status: string; voucherNo: string };
      action: string;
    }>('/api/integration/events/EVT-WMS-LOST-TEST-01/reconcile', {
      method: 'POST',
    });
    assert.equal(rec.status, 200);
    assert.equal(rec.data.event.status, 'RECONCILED');
    assert.equal(rec.data.event.voucherNo, simVoucher);
    assert.ok(rec.data.action.includes('RECONCILED_EXISTING_VOUCHER'));
  });

  it('traces forward and backward lineage for RM-CTRL-202604A and SO-2026-100', async () => {
    const fwd = await reqJson<{
      matchedNodes: Array<{ id: string }>;
      forwardEdges: unknown[];
      stats: { affectedOrders: string[]; affectedWorkOrders: string[]; affectedShipments: string[] };
      impactSummary: string;
    }>('/api/integration/trace?q=RM-CTRL-202604A');
    assert.equal(fwd.status, 200);
    assert.ok(fwd.data.matchedNodes.some((n) => n.id === 'RM-CTRL-202604A'));
    assert.ok(fwd.data.forwardEdges.length >= 6);
    assert.ok(fwd.data.stats.affectedWorkOrders.includes('WO-70'));
    assert.ok(fwd.data.stats.affectedShipments.includes('T-30'));
    assert.ok(fwd.data.stats.affectedOrders.includes('SO-2026-100'));

    const bwd = await reqJson<{
      backwardEdges: unknown[];
      nodes: Array<{ id: string; role: string }>;
    }>('/api/integration/trace?q=SO-2026-100');
    assert.equal(bwd.status, 200);
    assert.ok(bwd.data.backwardEdges.length >= 6);
    assert.ok(bwd.data.nodes.some((n) => n.id === 'RM-CTRL-202604A' && n.role === 'upstream'));
    assert.ok(bwd.data.nodes.some((n) => n.id === 'ECN-2026-019' && n.role === 'upstream'));
  });

  it('computes live KPIs, distinguishes unupdated null vs zero, and provides drilldown + blueprint export', async () => {
    const kpis = await reqJson<{
      metrics: Array<{ id: string; rawValue: number | null; dataStatus: string; drilldownCount: number }>;
    }>('/api/analytics/kpis');
    assert.equal(kpis.status, 200);
    assert.equal(kpis.data.metrics.length, 6);
    assert.ok(kpis.data.metrics.every((m) => m.dataStatus === 'live' && m.rawValue !== null));

    const drill = await reqJson<{
      metric: { id: string };
      formula: string;
      sourceRecords: Array<{ recordNo: string }>;
    }>('/api/analytics/kpis/otd/drilldown');
    assert.equal(drill.status, 200);
    assert.equal(drill.data.metric.id, 'otd');
    assert.ok(drill.data.sourceRecords.some((r) => r.recordNo === 'SO-2026-100'));

    // Disable OMS & TMS -> OTD must report unupdated (null) per Diagram 58
    await reqJson('/api/workspace', {
      method: 'PUT',
      body: JSON.stringify({ selectedSystems: ['ERP', 'MES'] }),
    });
    const kpisPartial = await reqJson<{
      metrics: Array<{ id: string; rawValue: number | null; dataStatus: string }>;
    }>('/api/analytics/kpis');
    const otdPartial = kpisPartial.data.metrics.find((m) => m.id === 'otd');
    assert.equal(otdPartial?.rawValue, null);
    assert.equal(otdPartial?.dataStatus, 'unupdated');

    // Restore FULL_SUITE
    await reqJson('/api/workspace/preset', {
      method: 'POST',
      body: JSON.stringify({ presetId: 'FULL_SUITE' }),
    });

    // Blueprint JSON export
    const bpJson = await reqJson<{
      companyName: string;
      selectedSystems: unknown[];
      governance: { quote: { bundleDiscountPct: number } };
    }>('/api/analytics/blueprint-export?format=json');
    assert.equal(bpJson.status, 200);
    assert.equal(bpJson.data.selectedSystems.length, 16);
    assert.equal(bpJson.data.governance.quote.bundleDiscountPct, 25);

    // Blueprint Markdown export
    const bpMdRes = await fetch(`${baseUrl}/api/analytics/blueprint-export?format=md`);
    assert.equal(bpMdRes.status, 200);
    assert.ok(bpMdRes.headers.get('content-type')?.includes('text/markdown'));
    const mdText = await bpMdRes.text();
    assert.ok(mdText.includes('OmniFactory AI 商业化蓝图与实施提案'));
    assert.ok(mdText.includes('Source-of-Truth'));
  });
});
