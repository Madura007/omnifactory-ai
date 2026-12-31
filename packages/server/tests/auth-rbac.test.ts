import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { ROLE_PERMISSIONS, type UserRole } from '@omnifactory/shared';
import { DEMO_ACCOUNTS, createTestContext, type LoggedInClient, type TestContext } from './helpers/factory.js';

describe('MT-01: Unauthenticated access denied across all business endpoints', () => {
  let ctx: TestContext;
  let seededMesId = '';
  let seededProposalId = '';

  const endpoints: Array<{ method: string; path: string; body?: Record<string, unknown> }> = [
    // Auth private routes
    { method: 'GET', path: '/auth/me' },
    { method: 'POST', path: '/auth/logout', body: {} },
    { method: 'POST', path: '/auth/change-password', body: { currentPassword: 'a', newPassword: 'b' } },
    // Workspace (4)
    { method: 'GET', path: '/workspace' },
    { method: 'PUT', path: '/workspace', body: { companyName: 'Hacked' } },
    { method: 'POST', path: '/workspace/preset', body: { presetId: 'STAGE_PILOT' } },
    { method: 'GET', path: '/workspace/governance' },
    // Systems (6)
    { method: 'GET', path: '/systems' },
    { method: 'GET', path: '/systems/MES/records' },
    { method: 'POST', path: '/systems/MES/records', body: { title: 'Unauth record' } },
    { method: 'PATCH', path: '/systems/MES/records/placeholder', body: { title: 'Patched' } },
    { method: 'POST', path: '/systems/MES/records/placeholder/advance', body: {} },
    { method: 'DELETE', path: '/systems/MES/records/placeholder' },
    // Imports (4)
    { method: 'GET', path: '/imports' },
    { method: 'POST', path: '/imports/stage', body: { systemCode: 'MES', rows: [] } },
    { method: 'POST', path: '/imports/batch-1/commit', body: {} },
    { method: 'POST', path: '/imports/batch-1/rollback', body: {} },
    // Integration (8)
    { method: 'GET', path: '/integration/events' },
    { method: 'POST', path: '/integration/events/emit', body: { eventId: 'E1' } },
    { method: 'POST', path: '/integration/events/EVT-1/reconcile', body: {} },
    { method: 'POST', path: '/integration/simulate-lost-ack', body: {} },
    { method: 'GET', path: '/integration/outbox' },
    { method: 'POST', path: '/integration/outbox/job-1/replay', body: {} },
    { method: 'POST', path: '/integration/inbound/sync', body: { systemCode: 'ERP', records: [] } },
    { method: 'GET', path: '/integration/trace?q=RM-CTRL-202604A' },
    // Analytics (3)
    { method: 'GET', path: '/analytics/kpis' },
    { method: 'GET', path: '/analytics/kpis/otd/drilldown' },
    { method: 'GET', path: '/analytics/blueprint-export?format=json' },
    // AI (11)
    { method: 'GET', path: '/ai/capabilities' },
    { method: 'GET', path: '/ai/settings' },
    { method: 'PUT', path: '/ai/settings', body: { provider: 'builtin' } },
    { method: 'GET', path: '/ai/history' },
    { method: 'DELETE', path: '/ai/history' },
    { method: 'POST', path: '/ai/chat', body: { message: 'hello' } },
    { method: 'POST', path: '/ai/system-copilot', body: { systemCode: 'MES', prompt: 'hi' } },
    { method: 'GET', path: '/ai/proposals' },
    { method: 'GET', path: '/ai/proposals/prop-1' },
    { method: 'POST', path: '/ai/proposals/prop-1/approve', body: {} },
    { method: 'POST', path: '/ai/proposals/prop-1/reject', body: {} },
    { method: 'POST', path: '/ai/actions/execute', body: { cardId: 'prop-1' } },
    // Admin (10)
    { method: 'GET', path: '/admin/users' },
    { method: 'POST', path: '/admin/users', body: { username: 'x' } },
    { method: 'PATCH', path: '/admin/users/u1', body: { role: 'admin' } },
    { method: 'GET', path: '/admin/audit' },
    { method: 'GET', path: '/admin/feature-flags' },
    { method: 'PUT', path: '/admin/feature-flags/FEATURE_BYOK_ENABLED', body: { enabled: true } },
    { method: 'GET', path: '/admin/service-accounts' },
    { method: 'POST', path: '/admin/service-accounts', body: { name: 'sa' } },
    { method: 'POST', path: '/admin/service-accounts/sa1/revoke', body: {} },
    { method: 'POST', path: '/admin/service-accounts/sa1/rotate', body: {} },
    { method: 'GET', path: '/admin/system-status' },
  ];

  before(async () => {
    ctx = await createTestContext({ appMode: 'demo' });
    seededMesId = ctx.instance.db.listRecords('MES')[0]?.id ?? 'placeholder';
    seededProposalId = ctx.instance.db.createActionProposal({
      sessionId: 's1',
      proposerId: 'p1',
      proposerName: 'p1',
      title: 'Test',
      description: 'Test',
      targetSystem: 'MES',
      actionType: 'update_status',
      riskLevel: 'low',
      payload: { recordId: seededMesId, newStatus: 'DONE' },
      payloadHash: 'hash-1',
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
    }).id;
  });

  after(async () => {
    await ctx.close();
  });

  it('keeps public probes and login accessible without authentication', async () => {
    const live = await ctx.fetchJson('/api/v1/health/live');
    assert.equal(live.status, 200);
    const ready = await ctx.fetchJson('/api/v1/health/ready');
    assert.equal(ready.status, 200);
    const compatLive = await ctx.fetchJson('/api/health/live');
    assert.equal(compatLive.status, 200);
    const badLogin = await ctx.fetchJson('/api/v1/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username: 'admin', password: 'WrongPassword!' }),
    });
    assert.equal(badLogin.status, 401);
  });

  for (const ep of endpoints) {
    it(`rejects unauthenticated ${ep.method} /api/v1${ep.path} with 401 AUTH_REQUIRED`, async () => {
      const resolvedPath = ep.path
        .replace('placeholder', seededMesId)
        .replace('prop-1', seededProposalId);
      const beforeAudit = ctx.instance.db.listAuditLogs({ limit: 500 }).pagination.total;
      const beforeRecs = ctx.instance.db.listRecords('MES').length;

      const res = await ctx.fetchJson<{ code: string; requestId: string }>(`/api/v1${resolvedPath}`, {
        method: ep.method,
        ...(ep.body !== undefined ? { body: JSON.stringify(ep.body) } : {}),
      });
      assert.equal(res.status, 401, `Expected 401 for ${ep.method} /api/v1${resolvedPath}, got ${res.status}`);
      assert.equal(res.data.code, 'AUTH_REQUIRED');
      assert.ok(res.data.requestId);

      // Verify zero side effects & zero business audit entries added
      assert.equal(ctx.instance.db.listRecords('MES').length, beforeRecs);
      assert.equal(ctx.instance.db.listAuditLogs({ limit: 500 }).pagination.total, beforeAudit);
    });
  }

  for (const ep of endpoints.slice(0, 14)) {
    it(`also rejects unauthenticated /api compat alias ${ep.method} /api${ep.path} with 401`, async () => {
      const resolvedPath = ep.path.replace('placeholder', seededMesId);
      const res = await ctx.fetchJson<{ code: string }>(`/api${resolvedPath}`, {
        method: ep.method,
        ...(ep.body !== undefined ? { body: JSON.stringify(ep.body) } : {}),
      });
      assert.equal(res.status, 401);
      assert.equal(res.data.code, 'AUTH_REQUIRED');
    });
  }
});

describe('MT-02: Full 4-role × endpoint RBAC matrix, CSRF, IDOR & disabled system guard', () => {
  let ctx: TestContext;
  const clients = {} as Record<UserRole, LoggedInClient>;

  const matrix: Array<{
    name: string;
    method: string;
    path: string;
    permission: string;
    body?: (role: UserRole) => Record<string, unknown>;
    okStatuses: number[];
    adminOnly?: boolean;
  }> = [
    { name: 'GET /workspace', method: 'GET', path: '/api/v1/workspace', permission: 'workspace:read', okStatuses: [200] },
    {
      name: 'PUT /workspace',
      method: 'PUT',
      path: '/api/v1/workspace',
      permission: 'workspace:write',
      body: () => ({ companyName: 'Matrix Factory' }),
      okStatuses: [200],
    },
    {
      name: 'POST /workspace/preset',
      method: 'POST',
      path: '/api/v1/workspace/preset',
      permission: 'workspace:preset',
      body: () => ({ presetId: 'FULL_SUITE' }),
      okStatuses: [200],
    },
    { name: 'GET /systems', method: 'GET', path: '/api/v1/systems', permission: 'systems:read', okStatuses: [200] },
    {
      name: 'POST /systems/MES/records',
      method: 'POST',
      path: '/api/v1/systems/MES/records',
      permission: 'systems:write',
      body: (r) => ({ recordNo: `RBAC-${r}-${Date.now()}`, title: `RBAC Create by ${r}` }),
      okStatuses: [201],
    },
    { name: 'GET /imports', method: 'GET', path: '/api/v1/imports', permission: 'imports:read', okStatuses: [200] },
    {
      name: 'POST /imports/stage',
      method: 'POST',
      path: '/api/v1/imports/stage',
      permission: 'imports:write',
      body: (r) => ({
        systemCode: 'MES',
        format: 'json',
        rows: [{ recordNo: `IMP-RBAC-${r}-${Date.now()}`, title: 'Stage Check' }],
      }),
      okStatuses: [201],
    },
    { name: 'GET /integration/events', method: 'GET', path: '/api/v1/integration/events', permission: 'integration:read', okStatuses: [200] },
    {
      name: 'POST /integration/events/emit',
      method: 'POST',
      path: '/api/v1/integration/events/emit',
      permission: 'integration:emit',
      body: (r) => ({
        eventId: `EVT-RBAC-${r}-${Date.now()}`,
        eventType: 'RBAC_PROBE',
        sourceSystem: 'MES',
        targetSystem: 'ERP',
        payload: {},
      }),
      okStatuses: [201],
    },
    {
      name: 'POST /integration/simulate-lost-ack',
      method: 'POST',
      path: '/api/v1/integration/simulate-lost-ack',
      permission: 'integration:simulate',
      body: (r) => ({ eventId: `EVT-SIM-${r}-${Date.now()}` }),
      okStatuses: [201],
    },
    { name: 'GET /analytics/kpis', method: 'GET', path: '/api/v1/analytics/kpis', permission: 'analytics:read', okStatuses: [200] },
    { name: 'GET /analytics/blueprint-export', method: 'GET', path: '/api/v1/analytics/blueprint-export', permission: 'analytics:export', okStatuses: [200] },
    { name: 'GET /ai/settings', method: 'GET', path: '/api/v1/ai/settings', permission: 'ai:settings', okStatuses: [200] },
    {
      name: 'POST /ai/chat',
      method: 'POST',
      path: '/api/v1/ai/chat',
      permission: 'ai:chat',
      body: () => ({ message: '分析当前工单风险', sessionId: `sess-rbac-${Date.now()}` }),
      okStatuses: [200],
    },
    { name: 'GET /admin/users', method: 'GET', path: '/api/v1/admin/users', permission: 'admin:users', okStatuses: [200], adminOnly: true },
    { name: 'GET /admin/audit', method: 'GET', path: '/api/v1/admin/audit', permission: 'admin:audit', okStatuses: [200], adminOnly: true },
    { name: 'GET /admin/feature-flags', method: 'GET', path: '/api/v1/admin/feature-flags', permission: 'admin:flags', okStatuses: [200], adminOnly: true },
    { name: 'GET /admin/service-accounts', method: 'GET', path: '/api/v1/admin/service-accounts', permission: 'admin:service_accounts', okStatuses: [200], adminOnly: true },
    { name: 'GET /admin/system-status', method: 'GET', path: '/api/v1/admin/system-status', permission: 'admin:users', okStatuses: [200], adminOnly: true },
  ];

  before(async () => {
    ctx = await createTestContext({ appMode: 'demo' });
    for (const role of ['admin', 'planner', 'supervisor', 'viewer'] as UserRole[]) {
      clients[role] = await ctx.loginAs(DEMO_ACCOUNTS[role].username, DEMO_ACCOUNTS[role].password);
    }
  });

  after(async () => {
    await ctx.close();
  });

  for (const role of ['admin', 'planner', 'supervisor', 'viewer'] as UserRole[]) {
    for (const entry of matrix) {
      const allowed = entry.adminOnly
        ? role === 'admin'
        : ROLE_PERMISSIONS[role].includes(entry.permission as (typeof ROLE_PERMISSIONS)[UserRole][number]);
      it(`role=${role} ${allowed ? 'ALLOW' : 'DENY'} ${entry.name}`, async () => {
        const beforeMes = ctx.instance.db.listRecords('MES').length;
        const beforeEvents = ctx.instance.db.listEvents().length;
        const res = await clients[role].fetchJson(entry.path, {
          method: entry.method,
          ...(entry.body ? { body: JSON.stringify(entry.body(role)) } : {}),
        });
        if (allowed) {
          assert.ok(
            entry.okStatuses.includes(res.status),
            `Expected ${entry.okStatuses.join('/')} for ${role} on ${entry.name}, got ${res.status}: ${JSON.stringify(res.data)}`,
          );
        } else {
          assert.equal(
            res.status,
            403,
            `Expected 403 for ${role} on ${entry.name}, got ${res.status}`,
          );
          assert.equal(ctx.instance.db.listRecords('MES').length, beforeMes);
          assert.equal(ctx.instance.db.listEvents().length, beforeEvents);
        }
      });
    }
  }

  it('rejects missing or forged CSRF token on mutating cookie requests with 403 CSRF_INVALID', async () => {
    const missing = await ctx.fetchJson<{ code: string }>('/api/v1/systems/MES/records', {
      method: 'POST',
      headers: { Cookie: clients.admin.cookie },
      body: JSON.stringify({ recordNo: 'CSRF-MISS-1', title: 'Should fail' }),
    });
    assert.equal(missing.status, 403);
    assert.equal(missing.data.code, 'CSRF_INVALID');

    const bad = await ctx.fetchJson<{ code: string }>('/api/v1/systems/MES/records', {
      method: 'POST',
      headers: { Cookie: clients.admin.cookie, 'X-CSRF-Token': 'forged-token-000' },
      body: JSON.stringify({ recordNo: 'CSRF-BAD-1', title: 'Should fail' }),
    });
    assert.equal(bad.status, 403);
    assert.equal(bad.data.code, 'CSRF_INVALID');
    assert.equal(ctx.instance.db.getRecordByNo('MES', 'CSRF-MISS-1'), null);
    assert.equal(ctx.instance.db.getRecordByNo('MES', 'CSRF-BAD-1'), null);
  });

  it('prevents IDOR: user B cannot read or delete user A AI history on same sessionId', async () => {
    const sess = 'shared-idor-session';
    const chatA = await clients.planner.fetchJson('/api/v1/ai/chat', {
      method: 'POST',
      body: JSON.stringify({ sessionId: sess, message: '我的私有工单交付排程分析' }),
    });
    assert.equal(chatA.status, 200);

    const histA = await clients.planner.fetchJson<{ messages: unknown[] }>(
      `/api/v1/ai/history?sessionId=${sess}`,
    );
    assert.equal(histA.status, 200);
    assert.equal(histA.data.messages.length, 2);

    // User B tries to read & delete same sessionId
    const histB = await clients.supervisor.fetchJson<{ messages: unknown[] }>(
      `/api/v1/ai/history?sessionId=${sess}`,
    );
    assert.equal(histB.status, 200);
    assert.equal(histB.data.messages.length, 0);

    const delB = await clients.supervisor.fetchJson<{ deleted: number }>(
      `/api/v1/ai/history?sessionId=${sess}`,
      { method: 'DELETE' },
    );
    assert.equal(delB.status, 200);
    assert.equal(delB.data.deleted, 0);

    // User A's history remains completely intact
    const histAAfter = await clients.planner.fetchJson<{ messages: unknown[] }>(
      `/api/v1/ai/history?sessionId=${sess}`,
    );
    assert.equal(histAAfter.data.messages.length, 2);
  });

  it('blocks writes to disabled systems with 403 SYSTEM_DISABLED', async () => {
    const switchRes = await clients.admin.fetchJson('/api/v1/workspace', {
      method: 'PUT',
      body: JSON.stringify({ selectedSystems: ['ERP', 'MES'] }),
    });
    assert.equal(switchRes.status, 200);

    const deniedCreate = await clients.admin.fetchJson<{ code: string }>('/api/v1/systems/QMS/records', {
      method: 'POST',
      body: JSON.stringify({ recordNo: 'QMS-DISABLED-1', title: 'Should be blocked' }),
    });
    assert.equal(deniedCreate.status, 403);
    assert.equal(deniedCreate.data.code, 'SYSTEM_DISABLED');
    assert.equal(ctx.instance.db.getRecordByNo('QMS', 'QMS-DISABLED-1'), null);

    // Restore FULL_SUITE
    await clients.admin.fetchJson('/api/v1/workspace/preset', {
      method: 'POST',
      body: JSON.stringify({ presetId: 'FULL_SUITE' }),
    });
  });

  it('blocks viewer from approving or rejecting proposals and blocks delete/rollback', async () => {
    const proposal = ctx.instance.db.createActionProposal({
      sessionId: 's-rbac',
      proposerId: clients.planner.user.id,
      proposerName: clients.planner.user.displayName,
      title: 'RBAC Prop',
      description: 'desc',
      targetSystem: 'MES',
      actionType: 'update_status',
      riskLevel: 'low',
      payload: { recordNo: 'WO-70', newStatus: 'TEST' },
      payloadHash: 'h',
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
    });
    const denyApprove = await clients.viewer.fetchJson(`/api/v1/ai/proposals/${proposal.id}/approve`, {
      method: 'POST',
    });
    assert.equal(denyApprove.status, 403);
    const denyReject = await clients.viewer.fetchJson(`/api/v1/ai/proposals/${proposal.id}/reject`, {
      method: 'POST',
    });
    assert.equal(denyReject.status, 403);
    const denyDel = await clients.viewer.fetchJson('/api/v1/systems/MES/records/nonexistent', {
      method: 'DELETE',
    });
    assert.equal(denyDel.status, 403);
  });
});

describe('MT-12: Account lockout, rate limit, scrypt hashing, session revocation, service accounts & security headers', () => {
  let ctx: TestContext;

  before(async () => {
    ctx = await createTestContext({ appMode: 'demo' });
    ctx.ensureUser({ username: 'locktest', password: 'GoodPassword@123', role: 'planner' });
    ctx.ensureUser({ username: 'pwdchange', password: 'OldPassword@123', role: 'planner' });
  });

  after(async () => {
    await ctx.close();
  });

  it('stores scrypt password hashes with zero plaintext passwords in DB', () => {
    const user = ctx.instance.db.getUserByUsername('locktest');
    assert.ok(user);
    assert.ok(user.passwordHash.startsWith('scrypt$'), `Expected scrypt hash prefix, got ${user.passwordHash.slice(0, 12)}`);
    assert.ok(!user.passwordHash.includes('GoodPassword@123'));
  });

  it('returns identical generic error for unknown user vs wrong password (no username enumeration)', async () => {
    const unknown = await ctx.fetchJson<{ code: string; message: string }>('/api/v1/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username: 'nobody_here_xyz', password: 'AnyPassword@123' }),
    });
    const wrong = await ctx.fetchJson<{ code: string; message: string }>('/api/v1/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username: 'admin', password: 'WrongPassword@123' }),
    });
    assert.equal(unknown.status, 401);
    assert.equal(wrong.status, 401);
    assert.equal(unknown.data.code, wrong.data.code);
    assert.equal(unknown.data.message, wrong.data.message);
  });

  it('locks account for 10 minutes after 5 consecutive wrong passwords', async () => {
    for (let i = 0; i < 4; i++) {
      const res = await ctx.fetchJson('/api/v1/auth/login', {
        method: 'POST',
        body: JSON.stringify({ username: 'locktest', password: `WrongPass#${i}` }),
      });
      assert.equal(res.status, 401);
    }
    const fifth = await ctx.fetchJson<{ code: string }>('/api/v1/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username: 'locktest', password: 'WrongPass#4' }),
    });
    assert.equal(fifth.status, 423);
    assert.equal(fifth.data.code, 'ACCOUNT_LOCKED');

    // Even the correct password must fail while locked
    const whileLocked = await ctx.fetchJson<{ code: string }>('/api/v1/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username: 'locktest', password: 'GoodPassword@123' }),
    });
    assert.equal(whileLocked.status, 423);
    assert.equal(whileLocked.data.code, 'ACCOUNT_LOCKED');

    const dbUser = ctx.instance.db.getUserByUsername('locktest')!;
    assert.equal(dbUser.status, 'locked');
    assert.ok(dbUser.lockedUntil);
    const lockDurationMs = new Date(dbUser.lockedUntil).getTime() - Date.now();
    assert.ok(lockDurationMs > 9 * 60_000 && lockDurationMs <= 10.5 * 60_000);
  });

  it('rate limits login attempts to 10/min per IP and returns 429 RATE_LIMITED on 11th', async () => {
    const rateCtx = await createTestContext({ appMode: 'demo' });
    try {
      for (let i = 0; i < 10; i++) {
        const res = await rateCtx.fetchJson('/api/v1/auth/login', {
          method: 'POST',
          body: JSON.stringify({ username: `nonexistent-${i}`, password: 'bad' }),
        });
        assert.equal(res.status, 401, `Attempt ${i + 1} should return 401`);
      }
      const eleventh = await rateCtx.fetchJson<{ code: string }>('/api/v1/auth/login', {
        method: 'POST',
        body: JSON.stringify({ username: 'nonexistent-11', password: 'bad' }),
      });
      assert.equal(eleventh.status, 429);
      assert.equal(eleventh.data.code, 'RATE_LIMITED');
    } finally {
      await rateCtx.close();
    }
  });

  it('revokes session on logout and on password change', async () => {
    const freshCtx = await createTestContext({ appMode: 'demo' });
    try {
      freshCtx.ensureUser({ username: 'revuser', password: 'OldPassword@123', role: 'planner' });
      const sess1 = await freshCtx.loginAs('revuser', 'OldPassword@123');
      const me1 = await sess1.fetchJson('/api/v1/auth/me');
      assert.equal(me1.status, 200);

      // Logout revokes immediately
      await sess1.logout();
      const afterLogout = await sess1.fetchJson('/api/v1/auth/me');
      assert.equal(afterLogout.status, 401);

      // Two active sessions; password change invalidates old session
      const sessA = await freshCtx.loginAs('revuser', 'OldPassword@123');
      const sessB = await freshCtx.loginAs('revuser', 'OldPassword@123');
      const chg = await sessA.fetchJson('/api/v1/auth/change-password', {
        method: 'POST',
        body: JSON.stringify({
          currentPassword: 'OldPassword@123',
          newPassword: 'NewStrongPassword@456',
        }),
      });
      assert.equal(chg.status, 200);

      const bAfter = await sessB.fetchJson('/api/v1/auth/me');
      assert.equal(bAfter.status, 401);

      const oldLogin = await freshCtx.fetchJson('/api/v1/auth/login', {
        method: 'POST',
        body: JSON.stringify({ username: 'revuser', password: 'OldPassword@123' }),
      });
      assert.equal(oldLogin.status, 401);

      const newLogin = await freshCtx.loginAs('revuser', 'NewStrongPassword@456');
      assert.equal((await newLogin.fetchJson('/api/v1/auth/me')).status, 200);
    } finally {
      await freshCtx.close();
    }
  });

  it('isolates service accounts: allows scoped inbound sync, denies admin, rotates & revokes immediately', async () => {
    const freshCtx = await createTestContext({ appMode: 'demo' });
    try {
      const admin = await freshCtx.loginAs(DEMO_ACCOUNTS.admin.username, DEMO_ACCOUNTS.admin.password);
      const createSa = await admin.fetchJson<{
        serviceAccount: { id: string; keyPrefix: string };
        apiKey: string;
      }>('/api/v1/admin/service-accounts', {
        method: 'POST',
        body: JSON.stringify({
          name: 'erp-inbound-bot',
          role: 'viewer',
          scopes: ['integration:inbound'],
        }),
      });
      assert.equal(createSa.status, 201);
      const oldKey = createSa.data.apiKey;
      const saId = createSa.data.serviceAccount.id;
      assert.ok(oldKey.startsWith('of_sa_'));

      // Works on scoped inbound route
      const inboundOk = await freshCtx.fetchJson<{ synced: number }>('/api/v1/integration/inbound/sync', {
        method: 'POST',
        headers: { 'X-API-Key': oldKey },
        body: JSON.stringify({
          systemCode: 'ERP',
          records: [{ recordNo: 'SA-INBOUND-001', title: 'ERP Inbound Test Row' }],
        }),
      });
      assert.equal(inboundOk.status, 200);
      assert.equal(inboundOk.data.synced, 1);

      // Rejected on admin route (403)
      const adminDeny = await freshCtx.fetchJson('/api/v1/admin/users', {
        headers: { 'X-API-Key': oldKey },
      });
      assert.equal(adminDeny.status, 403);

      // Rotate key -> old key immediately invalid (401), new key works (200)
      const rotated = await admin.fetchJson<{ apiKey: string }>(
        `/api/v1/admin/service-accounts/${saId}/rotate`,
        { method: 'POST' },
      );
      assert.equal(rotated.status, 200);
      const newKey = rotated.data.apiKey;
      assert.notEqual(newKey, oldKey);

      const oldAfterRotate = await freshCtx.fetchJson('/api/v1/integration/inbound/sync', {
        method: 'POST',
        headers: { 'X-API-Key': oldKey },
        body: JSON.stringify({ systemCode: 'ERP', records: [] }),
      });
      assert.equal(oldAfterRotate.status, 401);

      const newOk = await freshCtx.fetchJson('/api/v1/integration/inbound/sync', {
        method: 'POST',
        headers: { 'X-API-Key': newKey },
        body: JSON.stringify({ systemCode: 'ERP', records: [] }),
      });
      assert.equal(newOk.status, 200);

      // Revoke -> new key immediately returns 401
      const rev = await admin.fetchJson(`/api/v1/admin/service-accounts/${saId}/revoke`, {
        method: 'POST',
      });
      assert.equal(rev.status, 200);

      const afterRevoke = await freshCtx.fetchJson('/api/v1/integration/inbound/sync', {
        method: 'POST',
        headers: { 'X-API-Key': newKey },
        body: JSON.stringify({ systemCode: 'ERP', records: [] }),
      });
      assert.equal(afterRevoke.status, 401);
    } finally {
      await freshCtx.close();
    }
  });

  it('enforces security headers, strict CORS in production, and hides stack traces', async () => {
    const prodCtx = await createTestContext({
      appMode: 'production',
      config: {
        corsOrigins: ['https://trusted.omnifactory.example'],
        bootstrapAdminPassword: 'ProdAdminPassword@2026',
      },
    });
    try {
      const res = await prodCtx.fetchRaw('/api/v1/health/live', {
        headers: { Origin: 'https://trusted.omnifactory.example' },
      });
      assert.equal(res.status, 200);
      assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
      assert.equal(res.headers.get('x-frame-options'), 'DENY');
      assert.equal(res.headers.get('referrer-policy'), 'same-origin');
      assert.ok(res.headers.get('content-security-policy')?.includes("default-src 'self'"));
      assert.ok(res.headers.get('x-request-id'));
      assert.equal(
        res.headers.get('access-control-allow-origin'),
        'https://trusted.omnifactory.example',
      );

      // Untrusted CORS preflight strictly denied
      const evilPreflight = await prodCtx.fetchJson<{ code: string }>('/api/v1/workspace', {
        method: 'OPTIONS',
        headers: { Origin: 'https://evil.attacker.example' },
      });
      assert.equal(evilPreflight.status, 403);
      assert.equal(evilPreflight.data.code, 'CORS_DENIED');

      // Malformed JSON error never leaks stack trace in production
      const badJson = await prodCtx.fetchRaw('/api/v1/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{"broken":',
      });
      const errText = await badJson.text();
      assert.ok(badJson.status >= 400);
      assert.ok(!errText.includes('at JSON.parse'));
      assert.ok(!errText.includes('packages/server'));
    } finally {
      await prodCtx.close();
    }
  });
});
