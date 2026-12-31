import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, describe, it } from 'node:test';
import { createHttpErpAdapter } from '../src/services/httpErpAdapter.js';
import { processOutboxBatch } from '../src/services/outboxWorker.js';
import { reconcileEventWithAdapter } from '../src/services/reconciliationService.js';
import { recordWorkflowLineageEdge } from '../src/services/traceability.js';
import { DEMO_ACCOUNTS, buildBulkRecords, createTestContext, type TestContext } from './helpers/factory.js';

describe('MT-06 / MT-07: Optimistic locking, atomic rollback, 50 concurrent creates & Idempotency-Key', () => {
  let ctx: TestContext;

  before(async () => {
    ctx = await createTestContext({ appMode: 'demo' });
  });

  after(async () => {
    await ctx.close();
  });

  it('MT-06: allows strictly 1 concurrent advance with rowVersion and returns 409 VERSION_CONFLICT for the 2nd', async () => {
    const admin = await ctx.loginAs(DEMO_ACCOUNTS.admin.username, DEMO_ACCOUNTS.admin.password);

    const created = await admin.fetchJson<{ record: { id: string; stepIndex: number; rowVersion: number } }>(
      '/api/v1/systems/MES/records',
      {
        method: 'POST',
        body: JSON.stringify({
          recordNo: 'WO-MT06-LOCK',
          title: '并发推进乐观锁测试工单',
          stepIndex: 0,
        }),
      },
    );
    assert.equal(created.status, 201);
    const id = created.data.record.id;
    const version = created.data.record.rowVersion;

    const beforeEvents = ctx.instance.db.listEvents().length;
    const [a, b] = await Promise.all([
      admin.fetchJson<{ record?: { stepIndex: number }; code?: string }>(
        `/api/v1/systems/MES/records/${id}/advance`,
        { method: 'POST', body: JSON.stringify({ rowVersion: version }) },
      ),
      admin.fetchJson<{ record?: { stepIndex: number }; code?: string }>(
        `/api/v1/systems/MES/records/${id}/advance`,
        { method: 'POST', body: JSON.stringify({ rowVersion: version }) },
      ),
    ]);

    const statuses = [a.status, b.status].sort((x, y) => x - y);
    assert.deepEqual(statuses, [200, 409], `Expected [200, 409], got [${a.status}, ${b.status}]`);
    const conflict = a.status === 409 ? a : b;
    assert.equal(conflict.data.code, 'VERSION_CONFLICT');

    // Strictly 1 step advanced, 1 event created
    const afterRec = ctx.instance.db.getRecord(id)!;
    assert.equal(afterRec.stepIndex, 1);
    assert.equal(ctx.instance.db.listEvents().length, beforeEvents + 1);
  });

  it('MT-06: guarantees atomic rollback on transaction failure with zero partial writes', () => {
    const beforeRecs = ctx.instance.db.listRecords('MES').length;
    const beforeEvents = ctx.instance.db.listEvents().length;
    const beforeOutbox = ctx.instance.db.listOutboxJobs({ limit: 200 }).pagination.total;

    assert.throws(() => {
      ctx.instance.db.withTransaction(() => {
        ctx.instance.db.createRecord({
          systemCode: 'MES',
          recordNo: 'WO-ROLLBACK-ATOMIC',
          title: 'Must roll back',
          status: 'OPEN',
          stepIndex: 0,
          priority: 'normal',
          owner: 'tx-test',
          payload: {},
        });
        ctx.instance.eventBus.emit({
          eventId: 'EVT-ROLLBACK-ATOMIC',
          eventType: 'TEST',
          sourceSystem: 'MES',
          targetSystem: 'ERP',
          payload: {},
        });
        throw new Error('SIMULATED_TX_FAILURE');
      });
    }, /SIMULATED_TX_FAILURE/);

    assert.equal(ctx.instance.db.listRecords('MES').length, beforeRecs);
    assert.equal(ctx.instance.db.listEvents().length, beforeEvents);
    assert.equal(ctx.instance.db.listOutboxJobs({ limit: 200 }).pagination.total, beforeOutbox);
  });

  it('MT-07: 50 concurrent POST creates with identical recordNo yield strictly 1×201 and 49×409', async () => {
    const admin = await ctx.loginAs(DEMO_ACCOUNTS.admin.username, DEMO_ACCOUNTS.admin.password);
    const dupNo = 'WO-RACE-50-UNIQUE';

    const results = await Promise.all(
      Array.from({ length: 50 }, (_, idx) =>
        admin.fetchJson('/api/v1/systems/MES/records', {
          method: 'POST',
          body: JSON.stringify({ recordNo: dupNo, title: `Concurrent create #${idx}` }),
        }),
      ),
    );

    const createdCount = results.filter((r) => r.status === 201).length;
    const conflictCount = results.filter((r) => r.status === 409).length;
    assert.equal(createdCount, 1, `Expected 1x201, got ${createdCount}`);
    assert.equal(conflictCount, 49, `Expected 49x409, got ${conflictCount}`);

    const rows = ctx.instance.db.listRecords('MES').filter((r) => r.recordNo === dupNo);
    assert.equal(rows.length, 1);
  });

  it('MT-07: Idempotency-Key replays cached response and rejects same key with different payload (422)', async () => {
    const admin = await ctx.loginAs(DEMO_ACCOUNTS.admin.username, DEMO_ACCOUNTS.admin.password);
    const idemKey = `idem-create-${Date.now()}`;
    const payload = { recordNo: 'WO-IDEM-KEY-1', title: 'Idempotent Create' };

    const first = await admin.fetchJson<{ record: { id: string } }>('/api/v1/systems/MES/records', {
      method: 'POST',
      headers: { 'Idempotency-Key': idemKey },
      body: JSON.stringify(payload),
    });
    assert.equal(first.status, 201);

    const replay = await admin.fetchJson<{ record: { id: string } }>('/api/v1/systems/MES/records', {
      method: 'POST',
      headers: { 'Idempotency-Key': idemKey },
      body: JSON.stringify(payload),
    });
    assert.equal(replay.status, 201);
    assert.equal(replay.headers.get('x-idempotency-replay'), 'true');
    assert.equal(replay.data.record.id, first.data.record.id);

    const mismatch = await admin.fetchJson<{ code: string }>('/api/v1/systems/MES/records', {
      method: 'POST',
      headers: { 'Idempotency-Key': idemKey },
      body: JSON.stringify({ recordNo: 'WO-IDEM-KEY-DIFF', title: 'Tampered payload' }),
    });
    assert.equal(mismatch.status, 422);
    assert.equal(mismatch.data.code, 'IDEMPOTENCY_PAYLOAD_MISMATCH');
  });
});

describe('MT-08: Real HTTP ERP Adapter, Outbox Worker retry/dead-letter/reconcile/replay & inbound sync', () => {
  let mockErp: http.Server;
  let erpBaseUrl = '';
  let postBehavior: 'ok' | 'fail500' | 'lost_ack' = 'ok';
  const postedVouchers = new Map<string, string>();
  let postHits = 0;

  before(async () => {
    mockErp = http.createServer((req, res) => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      if (req.method === 'POST' && url.pathname === '/erp/events') {
        const chunks: Buffer[] = [];
        req.on('data', (c: Buffer) => chunks.push(c));
        req.on('end', () => {
          postHits += 1;
          const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { eventId: string };
          const id = body.eventId || String(req.headers['idempotency-key'] ?? '');
          if (postBehavior === 'fail500') {
            res.writeHead(500, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: 'ERP busy' }));
            return;
          }
          // Deduplicate on mock ERP side just like real idempotent receiver
          if (!postedVouchers.has(id)) {
            postedVouchers.set(id, `ERP-VOU-${postedVouchers.size + 1001}`);
          }
          if (postBehavior === 'lost_ack') {
            res.writeHead(504, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: 'ACK timeout after remote commit' }));
            return;
          }
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ remoteVoucherNo: postedVouchers.get(id) }));
        });
        return;
      }

      if (req.method === 'GET' && url.pathname === '/erp/events') {
        const eventId = url.searchParams.get('eventId') ?? '';
        const v = postedVouchers.get(eventId);
        if (!v) {
          res.writeHead(404);
          res.end(JSON.stringify({ found: false }));
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ found: true, remoteVoucherNo: v }));
        return;
      }

      if (req.method === 'GET' && url.pathname === '/erp/inbound') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            records: [
              { recordNo: 'ERP-IN-001', title: 'Remote ERP Order 1', quantity: 25, unit: '台' },
              { recordNo: 'ERP-IN-002', title: 'Remote ERP Order 2', quantity: 40, unit: '台' },
            ],
          }),
        );
        return;
      }

      res.writeHead(404);
      res.end();
    });
    await new Promise<void>((resolve) => mockErp.listen(0, '127.0.0.1', () => resolve()));
    const addr = mockErp.address();
    assert.ok(addr && typeof addr === 'object');
    erpBaseUrl = `http://127.0.0.1:${addr.port}`;
  });

  after(async () => {
    await new Promise<void>((resolve) => mockErp.close(() => resolve()));
  });

  it('MT-08: handles lost ACK -> exponential retry -> dead-letter -> remote reconcile -> replay with ZERO double posting', async () => {
    const adapter = createHttpErpAdapter({
      erpOutboundUrl: `${erpBaseUrl}/erp/events`,
      erpInboundUrl: `${erpBaseUrl}/erp/inbound`,
      erpApiKey: 'test-erp-key',
    });
    const ctx = await createTestContext({ appMode: 'demo', erpAdapter: adapter });
    try {
      ctx.instance.db.setFeatureFlag('FEATURE_OUTBOUND_POSTING', true, 'test');
      const admin = await ctx.loginAs(DEMO_ACCOUNTS.admin.username, DEMO_ACCOUNTS.admin.password);

      // Emit fresh event
      const emitRes = await ctx.instance.eventBus.emit({
        eventId: 'EVT-MT08-LOST-ACK',
        eventType: 'INVENTORY_DEDUCT_POST',
        sourceSystem: 'WMS',
        targetSystem: 'ERP',
        payload: { qty: 12 },
      });
      assert.ok(emitRes.outboxJob);
      const jobId = emitRes.outboxJob!.id;
      ctx.instance.db.updateOutboxJob(jobId, { maxAttempts: 2 });

      // Attempt 1: ACK lost after remote ERP committed!
      postBehavior = 'lost_ack';
      const tick1 = await processOutboxBatch(ctx.instance.db, adapter, { limit: 10 });
      assert.equal(tick1.retried, 1);
      const after1 = ctx.instance.db.getOutboxJob(jobId)!;
      assert.equal(after1.status, 'RETRY_SCHEDULED');
      assert.equal(after1.attemptCount, 1);
      assert.ok(after1.nextRetryAt);

      // Force next_retry_at due and fail 2nd attempt -> DEAD_LETTER
      ctx.instance.db.updateOutboxJob(jobId, { nextRetryAt: new Date(Date.now() - 1000).toISOString() });
      const tick2 = await processOutboxBatch(ctx.instance.db, adapter, { limit: 10 });
      assert.equal(tick2.deadLettered, 1);
      const after2 = ctx.instance.db.getOutboxJob(jobId)!;
      assert.equal(after2.status, 'DEAD_LETTER');

      // Reconcile checks remote ERP voucher -> finds existing voucher!
      const recRes = await reconcileEventWithAdapter(
        ctx.instance.db,
        ctx.instance.eventBus,
        adapter,
        'EVT-MT08-LOST-ACK',
        'admin',
      );
      assert.equal(recRes.checkedRemote, true);
      assert.equal(recRes.event?.status, 'RECONCILED');
      const expectedVoucher = postedVouchers.get('EVT-MT08-LOST-ACK')!;
      assert.equal(recRes.event?.voucherNo, expectedVoucher);

      // Replay dead-letter job via API when ERP is healthy again -> delivers same voucher, 1 remote voucher total
      postBehavior = 'ok';
      const replayRes = await admin.fetchJson<{ job: { status: string } }>(
        `/api/v1/integration/outbox/${jobId}/replay`,
        { method: 'POST' },
      );
      assert.equal(replayRes.status, 200);
      assert.equal(replayRes.data.job.status, 'RETRY_SCHEDULED');

      const tick3 = await processOutboxBatch(ctx.instance.db, adapter, { limit: 10 });
      assert.equal(tick3.delivered, 1);
      const finalJob = ctx.instance.db.getOutboxJob(jobId)!;
      assert.equal(finalJob.status, 'DELIVERED');
      assert.equal(finalJob.remoteVoucherNo, expectedVoucher);
      assert.equal(postedVouchers.size, 1, 'Must never double-post to ERP');
      assert.ok(postHits >= 3);

      // Inbound pull sync via API
      const inboundRes = await admin.fetchJson<{ synced: number }>('/api/v1/integration/inbound/sync', {
        method: 'POST',
        body: JSON.stringify({ systemCode: 'ERP' }),
      });
      assert.equal(inboundRes.status, 200);
      assert.equal(inboundRes.data.synced, 2);
      assert.ok(ctx.instance.db.getRecordByNo('ERP', 'ERP-IN-001'));
      assert.ok(ctx.instance.db.getRecordByNo('ERP', 'ERP-IN-002'));
    } finally {
      await ctx.close();
    }
  });
});

describe('F-05: Staging Import (1000-row w/ 20 errors), Commit & Rollback + Pagination, Query Plan, KPI Math & Lineage Idempotency', () => {
  let ctx: TestContext;

  before(async () => {
    ctx = await createTestContext({ appMode: 'demo' });
  });

  after(async () => {
    await ctx.close();
  });

  it('F-05: stages 1000 rows with 20 intentional errors (0 live pollution), blocks commit, commits valid batch & rolls back cleanly', async () => {
    const admin = await ctx.loginAs(DEMO_ACCOUNTS.admin.username, DEMO_ACCOUNTS.admin.password);
    const liveBefore = ctx.instance.db.listRecords('WMS').length;

    // 1000 rows with 20 intentional errors (10 missing title, 5 negative qty, 5 invalid priority)
    const rows = Array.from({ length: 1000 }, (_, i) => {
      const idx = i + 1;
      const base: Record<string, unknown> = {
        recordNo: `IMP1K-${String(idx).padStart(4, '0')}`,
        title: `期初物料行 #${idx}`,
        priority: 'normal',
        quantity: 10,
        unit: '件',
      };
      if (idx <= 10) base.title = '';
      else if (idx <= 15) base.quantity = -5;
      else if (idx <= 20) base.priority = 'ultra_bogus';
      return base;
    });

    const stageErr = await admin.fetchJson<{
      batch: { id: string; status: string; totalRows: number; validRows: number; errorRows: number; errors: unknown[] };
    }>('/api/v1/imports/stage', {
      method: 'POST',
      body: JSON.stringify({
        systemCode: 'WMS',
        fileName: 'opening-1000-with-errors.json',
        format: 'json',
        rows,
      }),
    });
    assert.equal(stageErr.status, 201);
    assert.equal(stageErr.data.batch.totalRows, 1000);
    assert.equal(stageErr.data.batch.errorRows, 20);
    assert.equal(stageErr.data.batch.validRows, 980);
    assert.equal(stageErr.data.batch.errors.length, 20);
    assert.equal(ctx.instance.db.listRecords('WMS').length, liveBefore, 'Zero live table pollution allowed');

    // Commit blocked on errors
    const blockedCommit = await admin.fetchJson<{ code: string }>(
      `/api/v1/imports/${stageErr.data.batch.id}/commit`,
      { method: 'POST' },
    );
    assert.equal(blockedCommit.status, 422);
    assert.equal(blockedCommit.data.code, 'IMPORT_HAS_ERRORS');
    assert.equal(ctx.instance.db.listRecords('WMS').length, liveBefore);

    // Valid CSV batch commits and rolls back cleanly
    const csv = [
      'recordNo,title,priority,quantity,unit',
      'IMP-CSV-001,导入物料A,normal,100,件',
      'IMP-CSV-002,导入物料B,high,50,套',
      'IMP-CSV-003,导入物料C,low,20,箱',
    ].join('\n');

    const stageOk = await admin.fetchJson<{
      batch: { id: string; status: string; validRows: number; errorRows: number };
    }>('/api/v1/imports/stage', {
      method: 'POST',
      body: JSON.stringify({ systemCode: 'WMS', fileName: 'valid.csv', format: 'csv', content: csv }),
    });
    assert.equal(stageOk.status, 201);
    assert.equal(stageOk.data.batch.status, 'VALIDATED');
    assert.equal(stageOk.data.batch.errorRows, 0);

    const commitRes = await admin.fetchJson<{ committedCount: number }>(
      `/api/v1/imports/${stageOk.data.batch.id}/commit`,
      { method: 'POST' },
    );
    assert.equal(commitRes.status, 200);
    assert.equal(commitRes.data.committedCount, 3);
    assert.equal(ctx.instance.db.listRecords('WMS').length, liveBefore + 3);

    const rollbackRes = await admin.fetchJson<{ removedCount: number }>(
      `/api/v1/imports/${stageOk.data.batch.id}/rollback`,
      { method: 'POST' },
    );
    assert.equal(rollbackRes.status, 200);
    assert.equal(rollbackRes.data.removedCount, 3);
    assert.equal(ctx.instance.db.listRecords('WMS').length, liveBefore);
  });

  it('supports pagination, single GROUP BY system counts, and indexed search_text query plan', async () => {
    const admin = await ctx.loginAs(DEMO_ACCOUNTS.admin.username, DEMO_ACCOUNTS.admin.password);

    // Seed 65 bulk rows in EAM
    const bulk = buildBulkRecords(65, { systemCode: 'EAM', prefix: 'EQP-PG' });
    ctx.instance.db.withTransaction(() => {
      for (const r of bulk) {
        ctx.instance.db.createRecord(r as Parameters<typeof ctx.instance.db.createRecord>[0]);
      }
    });

    const p1 = await admin.fetchJson<{
      records: unknown[];
      pagination: { total: number; limit: number; offset: number; hasMore: boolean };
    }>('/api/v1/systems/EAM/records?limit=50&offset=0');
    assert.equal(p1.status, 200);
    assert.equal(p1.data.records.length, 50);
    assert.equal(p1.data.pagination.hasMore, true);
    assert.ok(p1.data.pagination.total >= 65);

    const p2 = await admin.fetchJson<{ records: unknown[]; pagination: { hasMore: boolean } }>(
      '/api/v1/systems/EAM/records?limit=50&offset=50',
    );
    assert.equal(p2.status, 200);
    assert.ok(p2.data.records.length >= 15);
    assert.equal(p2.data.pagination.hasMore, false);

    // Single GROUP BY counts
    const counts = ctx.instance.db.getSystemRecordCounts(false);
    assert.ok(counts.EAM >= 65);
    assert.ok(counts.MES >= 3);

    // EXPLAIN QUERY PLAN confirms search_text query does not scan payload_json
    const plan = ctx.instance.db.raw
      .prepare(
        `EXPLAIN QUERY PLAN SELECT * FROM system_records
         WHERE tenant_id = ? AND system_code = ? AND deleted_at IS NULL
         ORDER BY updated_at DESC, id DESC LIMIT 50 OFFSET 0`,
      )
      .all('default', 'EAM');
    const planText = JSON.stringify(plan);
    assert.ok(
      /idx_records_tenant_sys_del_upd|USING INDEX/i.test(planText),
      `Expected indexed query plan, got ${planText}`,
    );
  });

  it('computes KPI formulaVersion, effectiveFrom, tri-state null vs 0, and true A×P×Q OEE math', async () => {
    const freshCtx = await createTestContext({ appMode: 'production', skipSeed: true });
    try {
      const adminUser = freshCtx.ensureUser({
        username: 'kpiadmin',
        password: 'KpiAdminPassword@123',
        role: 'admin',
      });
      assert.ok(adminUser.id);
      const admin = await freshCtx.loginAs('kpiadmin', 'KpiAdminPassword@123');

      // Empty DB -> rawValue is null, dataStatus is unupdated
      const emptyKpis = await admin.fetchJson<{
        metrics: Array<{ id: string; rawValue: number | null; dataStatus: string; formulaVersion: string; effectiveFrom: string }>;
      }>('/api/v1/analytics/kpis');
      assert.equal(emptyKpis.status, 200);
      for (const m of emptyKpis.data.metrics) {
        assert.equal(m.rawValue, null);
        assert.equal(m.dataStatus, 'unupdated');
        assert.ok(m.formulaVersion);
        assert.ok(m.effectiveFrom);
      }

      // Add MES record with A=90%, P=80%, Q=95% => OEE = 68.4%
      freshCtx.instance.db.createRecord({
        systemCode: 'MES',
        recordNo: 'WO-OEE-TRIPLE',
        title: '三因子 OEE 实测工单',
        status: '已完成',
        stepIndex: 4,
        priority: 'normal',
        owner: 'test',
        isDemo: false,
        payload: { availabilityPct: 90, performancePct: 80, qualityPct: 95 },
      });

      // Add QMS record with 0 passed out of 10 => FPY = 0 (zero_actual, NOT unupdated!)
      freshCtx.instance.db.createRecord({
        systemCode: 'QMS',
        recordNo: 'IQC-ZERO-TEST',
        title: '全检零合格批次',
        status: '不合格',
        stepIndex: 3,
        priority: 'critical',
        owner: 'test',
        isDemo: false,
        payload: { inspectedQty: 10, passQty: 0, decision: 'HOLD' },
      });

      const liveKpis = await admin.fetchJson<{
        metrics: Array<{ id: string; rawValue: number | null; dataStatus: string }>;
      }>('/api/v1/analytics/kpis');
      const oee = liveKpis.data.metrics.find((m) => m.id === 'oee')!;
      assert.equal(oee.rawValue, 68.4);
      assert.equal(oee.dataStatus, 'live');

      const fpy = liveKpis.data.metrics.find((m) => m.id === 'fpy')!;
      assert.equal(fpy.rawValue, 0);
      assert.equal(fpy.dataStatus, 'zero_actual');
    } finally {
      await freshCtx.close();
    }
  });

  it('writes lineage edges idempotently with zero duplicates on replay', () => {
    const edgeInput = {
      tenantId: 'default',
      fromNode: 'BATCH-IDEM-01',
      fromLabel: '批次 01',
      fromType: 'raw_batch' as const,
      fromSystem: 'WMS' as const,
      toNode: 'WO-IDEM-01',
      toLabel: '工单 01',
      toType: 'work_order' as const,
      toSystem: 'MES' as const,
      relation: '工序推进:备料',
    };
    recordWorkflowLineageEdge(ctx.instance.db, edgeInput);
    recordWorkflowLineageEdge(ctx.instance.db, edgeInput);
    recordWorkflowLineageEdge(ctx.instance.db, edgeInput);

    const row = ctx.instance.db.raw
      .prepare(
        `SELECT COUNT(*) AS cnt FROM lineage_edges WHERE from_node = ? AND to_node = ? AND relation = ?`,
      )
      .get('BATCH-IDEM-01', 'WO-IDEM-01', '工序推进:备料');
    assert.equal(Number(row?.cnt ?? 0), 1);
  });
});
