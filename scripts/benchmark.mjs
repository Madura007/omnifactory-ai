import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { pathToFileURL } from 'node:url';

function parseArgs(argv) {
  let rows = 100_000;
  let cleanup = true;
  for (let i = 2; i < argv.length; i++) {
    if (argv[i] === '--rows' && argv[i + 1]) {
      rows = Math.max(100, Number(argv[i + 1]) || 100_000);
      i += 1;
    } else if (argv[i] === '--no-cleanup') {
      cleanup = false;
    } else if (argv[i] === '--cleanup') {
      cleanup = true;
    }
  }
  return { rows, cleanup };
}

function percentile(samples, p) {
  if (samples.length === 0) return 0;
  const sorted = [...samples].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return Number(sorted[Math.max(0, idx)].toFixed(2));
}

async function timeRequest(fn, iterations = 25) {
  const times = [];
  for (let i = 0; i < iterations; i++) {
    const t0 = performance.now();
    await fn(i);
    times.push(performance.now() - t0);
  }
  return { p50: percentile(times, 50), p95: percentile(times, 95), max: Number(Math.max(...times).toFixed(2)) };
}

async function main() {
  const { rows, cleanup } = parseArgs(process.argv);
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'omnifactory-bench-'));
  const dbPath = path.join(tmpDir, 'bench.db');

  const appModUrl = pathToFileURL(path.resolve('packages/server/dist/app.js')).href;
  const { createApp } = await import(appModUrl);

  const instance = createApp(dbPath, {
    appMode: 'demo',
    config: { logLevel: 'error' },
  });

  // Bulk seed N rows directly inside fast batched transactions
  const seedStart = performance.now();
  const systems = ['MES', 'WMS', 'ERP', 'QMS', 'OMS', 'SRM', 'APS', 'EAM'];
  const statuses = ['待排程', '执行中', '核验中', '已完成'];
  const priorities = ['low', 'normal', 'high', 'critical'];
  const insertStmt = instance.db.raw.prepare(`
    INSERT INTO system_records (
      id, tenant_id, system_code, record_no, title, status, step_index, priority,
      owner, batch_no, quantity, unit, row_version, deleted_at, search_text, is_demo,
      payload_json, created_at, updated_at
    ) VALUES (?, 'default', ?, ?, ?, ?, ?, ?, ?, ?, ?, '件', 1, NULL, ?, 0, ?, ?, ?)
  `);

  const batchSize = 5_000;
  const baseTs = Date.now() - rows * 1000;
  for (let offset = 0; offset < rows; offset += batchSize) {
    const end = Math.min(rows, offset + batchSize);
    instance.db.raw.exec('BEGIN IMMEDIATE');
    try {
      for (let i = offset; i < end; i++) {
        const sys = systems[i % systems.length];
        const recNo = `BENCH-${sys}-${String(i + 1).padStart(7, '0')}`;
        const title = `压测合成单据 #${i + 1} (${sys})`;
        const status = statuses[i % statuses.length];
        const prio = priorities[i % priorities.length];
        const ts = new Date(baseTs + i * 1000).toISOString();
        const batchNo = `BCH-${String(Math.floor(i / 20)).padStart(5, '0')}`;
        const searchText = `${recNo} ${title} ${status} bench ${batchNo}`.toLowerCase();
        insertStmt.run(
          `bench-id-${i + 1}`,
          sys,
          recNo,
          title,
          status,
          i % 5,
          prio,
          'bench-user',
          batchNo,
          (i % 500) + 1,
          searchText,
          JSON.stringify({ idx: i + 1, oeePct: 82.5, progressPct: 50 }),
          ts,
          ts,
        );
      }
      instance.db.raw.exec('COMMIT');
    } catch (err) {
      instance.db.raw.exec('ROLLBACK');
      throw err;
    }
  }
  const seedMs = Math.round(performance.now() - seedStart);

  const server = http.createServer(instance.app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  // Login as demo admin
  const loginRes = await fetch(`${baseUrl}/api/v1/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'admin', password: 'Admin@123456' }),
  });
  if (loginRes.status !== 200) {
    throw new Error(`Benchmark login failed: ${loginRes.status}`);
  }
  const loginJson = await loginRes.json();
  const csrf = loginJson.csrfToken;
  const setCookie = loginRes.headers.getSetCookie?.() ?? [loginRes.headers.get('set-cookie') ?? ''];
  const cookie = setCookie.map((c) => c.split(';')[0]).filter(Boolean).join('; ');
  const authHeaders = {
    'Content-Type': 'application/json',
    Cookie: cookie,
    'X-CSRF-Token': csrf,
  };

  const mesTotal = instance.db.getSystemRecordCounts(false).MES;
  const lastOffset = Math.max(0, mesTotal - 50);

  // 1. Paginated 50-row list (first page & last page)
  const firstPage = await timeRequest(async () => {
    const res = await fetch(`${baseUrl}/api/v1/systems/MES/records?limit=50&offset=0`, { headers: authHeaders });
    if (res.status !== 200) throw new Error(`firstPage status ${res.status}`);
    await res.text();
  }, 25);

  const lastPage = await timeRequest(async () => {
    const res = await fetch(`${baseUrl}/api/v1/systems/MES/records?limit=50&offset=${lastOffset}`, { headers: authHeaders });
    if (res.status !== 200) throw new Error(`lastPage status ${res.status}`);
    await res.text();
  }, 25);

  // 2. Core single-record / counts read P95
  const countsRead = await timeRequest(async () => {
    const res = await fetch(`${baseUrl}/api/v1/systems`, { headers: authHeaders });
    if (res.status !== 200) throw new Error(`countsRead status ${res.status}`);
    await res.text();
  }, 25);

  // 3. Write P95 (create + update with rowVersion)
  const writeLat = await timeRequest(async (i) => {
    const createRes = await fetch(`${baseUrl}/api/v1/systems/MES/records`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ recordNo: `BENCH-WR-${Date.now()}-${i}`, title: `压测写入 #${i}` }),
    });
    if (createRes.status !== 201) throw new Error(`create status ${createRes.status}`);
    const created = await createRes.json();
    const patchRes = await fetch(`${baseUrl}/api/v1/systems/MES/records/${created.record.id}`, {
      method: 'PATCH',
      headers: authHeaders,
      body: JSON.stringify({ title: `压测更新 #${i}`, rowVersion: created.record.rowVersion }),
    });
    if (patchRes.status !== 200) throw new Error(`patch status ${patchRes.status}`);
    await patchRes.text();
  }, 15);

  // 4. Builtin AI response P95
  const aiLat = await timeRequest(async (i) => {
    const res = await fetch(`${baseUrl}/api/v1/ai/chat`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ message: '分析当前系统职责边界', sessionId: `bench-ai-${i}` }),
    });
    if (res.status !== 200) throw new Error(`ai status ${res.status}`);
    await res.text();
  }, 10);

  // 5. 50 concurrent HTTP requests error rate
  const concResults = await Promise.all(
    Array.from({ length: 50 }, (_, idx) =>
      fetch(
        idx % 2 === 0
          ? `${baseUrl}/api/v1/systems/MES/records?limit=50&offset=0`
          : `${baseUrl}/api/v1/systems`,
        { headers: authHeaders },
      ).then((r) => r.status),
    ),
  );
  const concErrors = concResults.filter((s) => s < 200 || s >= 400).length;
  const concErrorRatePct = Number(((concErrors / concResults.length) * 100).toFixed(3));

  const pageRatio = firstPage.p95 > 0 ? Number((lastPage.p95 / firstPage.p95).toFixed(2)) : 1;

  const checks = [
    { name: 'firstPageP95Ms <= 800', pass: firstPage.p95 <= 800, actual: firstPage.p95, target: 800 },
    { name: 'lastPageP95Ms <= 800', pass: lastPage.p95 <= 800, actual: lastPage.p95, target: 800 },
    { name: 'lastToFirstPageRatio <= 2.0', pass: pageRatio <= 2.0, actual: pageRatio, target: 2.0 },
    { name: 'countsReadP95Ms <= 300', pass: countsRead.p95 <= 300, actual: countsRead.p95, target: 300 },
    { name: 'writeP95Ms <= 500', pass: writeLat.p95 <= 500, actual: writeLat.p95, target: 500 },
    { name: 'aiBuiltinP95Ms <= 2000', pass: aiLat.p95 <= 2000, actual: aiLat.p95, target: 2000 },
    { name: 'concurrent50ErrorRatePct < 0.1', pass: concErrorRatePct < 0.1, actual: concErrorRatePct, target: 0.1 },
  ];

  const report = {
    rowsSeeded: rows,
    mesRows: mesTotal,
    seedDurationMs: seedMs,
    metrics: {
      firstPage,
      lastPage,
      lastToFirstPageRatio: pageRatio,
      countsRead,
      writeCreatePatch: writeLat,
      aiBuiltin: aiLat,
      concurrent50: { requests: 50, errors: concErrors, errorRatePct: concErrorRatePct },
    },
    checks,
    passed: checks.every((c) => c.pass),
  };

  console.log(JSON.stringify(report, null, 2));

  await new Promise((resolve) => server.close(() => resolve()));
  instance.db.close();
  if (cleanup) {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  if (!report.passed) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
