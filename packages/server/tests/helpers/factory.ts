import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AppMode, SystemCode, SystemRecord, UserProfile, UserRole } from '@omnifactory/shared';
import { createApp, type AppInstance, type CreateAppOptions } from '../../src/app.js';
import { hashPassword } from '../../src/auth/password.js';
import type { AppConfig } from '../../src/config/env.js';

/**
 * Deterministic seedable PRNG (mulberry32) so every generated dataset is repeatable.
 */
export function createRng(seed = 20260418): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function pick<T>(rng: () => number, items: readonly T[]): T {
  return items[Math.floor(rng() * items.length)];
}

export function intRange(rng: () => number, min: number, max: number): number {
  return min + Math.floor(rng() * (max - min + 1));
}

export function makeTempDbPath(prefix = 'of-test'): { dir: string; dbPath: string; cleanup: () => void } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `${prefix}-`));
  const dbPath = path.join(dir, 'omnifactory-test.db');
  return {
    dir,
    dbPath,
    cleanup: () => {
      try {
        fs.rmSync(dir, { recursive: true, force: true });
      } catch {
        // Ignore locked file retries on Windows after DB close
      }
    },
  };
}

export interface LoggedInClient {
  user: UserProfile;
  cookie: string;
  csrfToken: string;
  permissions: string[];
  fetchRaw: (apiPath: string, init?: RequestInit) => Promise<Response>;
  fetchJson: <T = Record<string, unknown>>(
    apiPath: string,
    init?: RequestInit,
  ) => Promise<{ status: number; data: T; headers: Headers }>;
  logout: () => Promise<void>;
}

export interface TestContext {
  instance: AppInstance;
  server: http.Server;
  baseUrl: string;
  dbPath: string;
  tempDir?: string;
  fetchRaw: (apiPath: string, init?: RequestInit) => Promise<Response>;
  fetchJson: <T = Record<string, unknown>>(
    apiPath: string,
    init?: RequestInit,
  ) => Promise<{ status: number; data: T; headers: Headers }>;
  loginAs: (username: string, password: string, extraHeaders?: Record<string, string>) => Promise<LoggedInClient>;
  ensureUser: (input: {
    username: string;
    password: string;
    role: UserRole;
    displayName?: string;
  }) => UserProfile;
  close: () => Promise<void>;
}

export interface TestContextOptions {
  useTempFile?: boolean;
  dbPath?: string;
  appMode?: AppMode;
  skipSeed?: boolean;
  config?: Partial<AppConfig>;
  erpAdapter?: CreateAppOptions['erpAdapter'];
}

function extractSetCookie(headers: Headers): string {
  const getSetCookie = (headers as Headers & { getSetCookie?: () => string[] }).getSetCookie;
  const list = typeof getSetCookie === 'function' ? getSetCookie.call(headers) : [];
  if (list.length > 0) {
    return list.map((c) => c.split(';')[0]).join('; ');
  }
  const single = headers.get('set-cookie');
  return single ? single.split(';')[0] : '';
}

export async function createTestContext(opts: TestContextOptions = {}): Promise<TestContext> {
  const temp = opts.useTempFile && !opts.dbPath ? makeTempDbPath() : undefined;
  const dbPath = opts.dbPath ?? temp?.dbPath ?? ':memory:';
  const appMode = opts.appMode ?? 'demo';

  const instance = createApp(dbPath, {
    appMode,
    skipSeed: opts.skipSeed,
    erpAdapter: opts.erpAdapter,
    config: {
      ...(appMode === 'production'
        ? {
            sessionSecret: 'test-prod-session-secret-0123456789abcdef',
            encryptionKey: 'test-prod-encryption-key-0123456789abcdef',
          }
        : {}),
      ...(opts.config ?? {}),
    },
  });

  const server = http.createServer(instance.app);
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const addr = server.address();
  if (!addr || typeof addr !== 'object') {
    throw new Error('Failed to bind ephemeral test server');
  }
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  const fetchRaw = (apiPath: string, init: RequestInit = {}): Promise<Response> => {
    const target = apiPath.startsWith('http') ? apiPath : `${baseUrl}${apiPath}`;
    return fetch(target, init);
  };

  const fetchJson = async <T = Record<string, unknown>>(
    apiPath: string,
    init: RequestInit = {},
  ): Promise<{ status: number; data: T; headers: Headers }> => {
    const headers = new Headers(init.headers ?? {});
    if (init.body && !headers.has('content-type')) {
      headers.set('content-type', 'application/json');
    }
    const res = await fetchRaw(apiPath, { ...init, headers });
    const text = await res.text();
    let data = {} as T;
    try {
      data = text ? (JSON.parse(text) as T) : ({} as T);
    } catch {
      data = text as unknown as T;
    }
    return { status: res.status, data, headers: res.headers };
  };

  const loginAs = async (
    username: string,
    password: string,
    extraHeaders: Record<string, string> = {},
  ): Promise<LoggedInClient> => {
    const res = await fetchRaw('/api/v1/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...extraHeaders },
      body: JSON.stringify({ username, password }),
    });
    const text = await res.text();
    if (res.status !== 200) {
      throw new Error(`loginAs(${username}) failed with ${res.status}: ${text}`);
    }
    const body = JSON.parse(text) as {
      user: UserProfile;
      csrfToken: string;
      permissions: string[];
    };
    const cookie = extractSetCookie(res.headers);
    let currentCsrf = body.csrfToken;

    const clientFetchRaw = (apiPath: string, init: RequestInit = {}): Promise<Response> => {
      const method = (init.method ?? 'GET').toUpperCase();
      const headers = new Headers(init.headers ?? {});
      if (cookie && !headers.has('cookie')) {
        headers.set('cookie', cookie);
      }
      if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(method) && currentCsrf && !headers.has('x-csrf-token')) {
        headers.set('x-csrf-token', currentCsrf);
      }
      if (init.body && !headers.has('content-type')) {
        headers.set('content-type', 'application/json');
      }
      return fetchRaw(apiPath, { ...init, headers });
    };

    const clientFetchJson = async <T = Record<string, unknown>>(
      apiPath: string,
      init: RequestInit = {},
    ): Promise<{ status: number; data: T; headers: Headers }> => {
      const res2 = await clientFetchRaw(apiPath, init);
      const raw = await res2.text();
      let data = {} as T;
      try {
        data = raw ? (JSON.parse(raw) as T) : ({} as T);
      } catch {
        data = raw as unknown as T;
      }
      return { status: res2.status, data, headers: res2.headers };
    };

    return {
      user: body.user,
      cookie,
      get csrfToken() {
        return currentCsrf;
      },
      permissions: body.permissions,
      fetchRaw: clientFetchRaw,
      fetchJson: clientFetchJson,
      logout: async () => {
        await clientFetchRaw('/api/v1/auth/logout', { method: 'POST' });
        currentCsrf = '';
      },
    };
  };

  const ensureUser = (input: {
    username: string;
    password: string;
    role: UserRole;
    displayName?: string;
  }): UserProfile => {
    const existing = instance.db.getUserByUsername(input.username);
    if (existing) {
      return {
        id: existing.id,
        tenantId: existing.tenantId,
        username: existing.username,
        displayName: existing.displayName,
        role: existing.role,
        status: existing.status,
        createdAt: existing.createdAt,
        updatedAt: existing.updatedAt,
      };
    }
    return instance.db.createUser({
      username: input.username,
      displayName: input.displayName ?? input.username,
      passwordHash: hashPassword(input.password),
      role: input.role,
      status: 'active',
    });
  };

  const close = async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
    instance.db.close();
    temp?.cleanup();
  };

  return {
    instance,
    server,
    baseUrl,
    dbPath,
    tempDir: temp?.dir,
    fetchRaw,
    fetchJson,
    loginAs,
    ensureUser,
    close,
  };
}

export const DEMO_ACCOUNTS = {
  admin: { username: 'admin', password: 'Admin@123456' },
  planner: { username: 'planner', password: 'Planner@123456' },
  supervisor: { username: 'supervisor', password: 'Super@123456' },
  viewer: { username: 'viewer', password: 'Viewer@123456' },
} as const;

/**
 * Generates synthetic non-demo, non-seed customer records (ZERO real customer data, ZERO seed IDs).
 */
export function buildCustomCustomerDataset(seed = 42): Array<Omit<SystemRecord, 'id' | 'createdAt' | 'updatedAt'>> {
  const rng = createRng(seed);
  const custCode = `ACME-SYNTH-${intRange(rng, 100, 999)}`;
  const batch = `LOT-CUSTOM-${intRange(rng, 1000, 9999)}`;
  return [
    {
      systemCode: 'OMS',
      recordNo: `ORD-CUST-${intRange(rng, 100, 999)}`,
      title: `${custCode} 定制阀体 40 件订单`,
      status: '部分履约中',
      stepIndex: 2,
      priority: 'high',
      owner: '计划员甲',
      dueDate: '2026-06-30',
      quantity: 40,
      unit: '件',
      isDemo: false,
      payload: {
        customerCode: custCode,
        shippedQty: 10,
        pendingQty: 30,
        onTimeRisk: 'medium',
        contactMobile: '13912345678',
        contactEmail: 'buyer@synthetic.example',
        unitCostCny: 980,
        grossMarginPct: 33.2,
      },
    },
    {
      systemCode: 'MES',
      recordNo: `JOB-CUST-${intRange(rng, 100, 999)}`,
      title: `${custCode} 阀体加工工单`,
      status: '工序执行中',
      stepIndex: 2,
      priority: 'high',
      owner: '班长乙',
      batchNo: batch,
      quantity: 30,
      unit: '件',
      isDemo: false,
      payload: {
        progressPct: 55,
        completedQty: 16,
        wipQty: 14,
        availabilityPct: 90,
        performancePct: 92,
        qualityPct: 98,
        unitCost: 650,
      },
    },
    {
      systemCode: 'WMS',
      recordNo: `BIN-CUST-${intRange(rng, 100, 999)}`,
      title: `自定义仓位：${batch} 原料批次`,
      status: '库存偏低',
      stepIndex: 2,
      priority: 'high',
      owner: '仓管丙',
      batchNo: batch,
      quantity: 22,
      unit: '件',
      isDemo: false,
      payload: {
        bookQty: 22,
        physicalQty: 22,
        availableQty: 18,
        holdQty: 4,
        shortageQty: 8,
        mobile: '13700001111',
      },
    },
    {
      systemCode: 'QMS',
      recordNo: `INS-CUST-${intRange(rng, 100, 999)}`,
      title: `${batch} 终检隔离待判批次`,
      status: '待检冻结',
      stepIndex: 3,
      priority: 'critical',
      owner: '质检丁',
      batchNo: batch,
      quantity: 4,
      unit: '件',
      isDemo: false,
      payload: {
        inspectedQty: 20,
        passQty: 16,
        holdQty: 4,
        decision: 'HOLD',
      },
    },
    {
      systemCode: 'SRM',
      recordNo: `VND-CUST-${intRange(rng, 100, 999)}`,
      title: '合成供应商阀芯延期交付预警',
      status: '延期预警',
      stepIndex: 2,
      priority: 'high',
      owner: '采购戊',
      quantity: 8,
      unit: '件',
      isDemo: false,
      payload: {
        delayDays: 3,
        onTimeCommitted: false,
        unitPriceCny: 420,
      },
    },
    {
      systemCode: 'PLM',
      recordNo: `CHG-CUST-${intRange(rng, 100, 999)}`,
      title: '阀体密封圈公差变更 ECN',
      status: '已发布生效',
      stepIndex: 3,
      priority: 'high',
      owner: '研发己',
      version: 'v3.1',
      isDemo: false,
      payload: {
        fromVersion: 'v3.0',
        toVersion: 'v3.1',
        affectedDocs: [batch],
      },
    },
  ];
}

/**
 * Generates N synthetic records deterministically for bulk pagination/import/benchmark testing.
 */
export function buildBulkRecords(
  count: number,
  options: { systemCode?: SystemCode; prefix?: string; seed?: number } = {},
): Array<Record<string, unknown>> {
  const rng = createRng(options.seed ?? 99991);
  const sys = options.systemCode ?? 'MES';
  const prefix = options.prefix ?? 'BLK';
  const priorities = ['low', 'normal', 'high', 'critical'] as const;
  const statuses = ['待排程', '执行中', '核验中', '已完成'] as const;
  const rows: Array<Record<string, unknown>> = [];

  for (let i = 0; i < count; i++) {
    rows.push({
      systemCode: sys,
      recordNo: `${prefix}-${String(i + 1).padStart(6, '0')}`,
      title: `批量合成单据 #${i + 1} 批次-${intRange(rng, 10, 99)}`,
      status: pick(rng, statuses),
      stepIndex: intRange(rng, 0, 4),
      priority: pick(rng, priorities),
      owner: `操作员${intRange(rng, 1, 20)}`,
      batchNo: `B-${String(Math.floor(i / 10) + 1).padStart(4, '0')}`,
      quantity: intRange(rng, 1, 500),
      unit: '件',
      payload: { seq: i + 1, synthetic: true },
    });
  }
  return rows;
}
