import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, it } from 'node:test';
import {
  ALL_PERMISSIONS,
  ROLE_LABELS,
  ROLE_PERMISSIONS,
  canApproveRisk,
  hasPermission,
  type UserRole,
} from '@omnifactory/shared';
import {
  ApiError,
  api,
  getCsrfToken,
  setCsrfToken,
  setUnauthorizedHandler,
} from '../src/api/client.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const WEB_ROOT = path.resolve(__dirname, '..');

describe('@omnifactory/web RBAC & security invariants', () => {
  it('verifies all 4 roles have exact permission hierarchies and labels', () => {
    const roles: UserRole[] = ['admin', 'planner', 'supervisor', 'viewer'];
    for (const role of roles) {
      assert.ok(ROLE_LABELS[role], `ROLE_LABELS missing ${role}`);
      assert.ok(ROLE_PERMISSIONS[role].length > 0);
      assert.equal(hasPermission(role, 'workspace:read'), true);
      assert.equal(hasPermission(role, 'systems:read'), true);
      assert.equal(hasPermission(role, 'analytics:read'), true);
    }

    assert.equal(ROLE_PERMISSIONS.admin.length, ALL_PERMISSIONS.length);
    for (const perm of ALL_PERMISSIONS) {
      assert.equal(hasPermission('admin', perm), true);
    }
    assert.equal(hasPermission('viewer', 'systems:write'), false);
    assert.equal(hasPermission('viewer', 'systems:advance'), false);
    assert.equal(hasPermission('viewer', 'systems:delete'), false);
    assert.equal(hasPermission('viewer', 'imports:commit'), false);
    assert.equal(hasPermission('viewer', 'imports:rollback'), false);
    assert.equal(hasPermission('viewer', 'ai:approve:low'), false);
    assert.equal(hasPermission('viewer', 'admin:users'), false);
    assert.equal(hasPermission('planner', 'admin:users'), false);
    assert.equal(hasPermission('supervisor', 'admin:audit'), false);
  });

  it('enforces approval risk matrix consistently across roles', () => {
    assert.equal(canApproveRisk('admin', 'low'), true);
    assert.equal(canApproveRisk('admin', 'medium'), true);
    assert.equal(canApproveRisk('admin', 'high'), true);

    assert.equal(canApproveRisk('planner', 'low'), true);
    assert.equal(canApproveRisk('planner', 'medium'), true);
    assert.equal(canApproveRisk('planner', 'high'), false);

    assert.equal(canApproveRisk('supervisor', 'low'), true);
    assert.equal(canApproveRisk('supervisor', 'medium'), true);
    assert.equal(canApproveRisk('supervisor', 'high'), false);

    assert.equal(canApproveRisk('viewer', 'low'), false);
    assert.equal(canApproveRisk('viewer', 'medium'), false);
    assert.equal(canApproveRisk('viewer', 'high'), false);
  });

  it('ships offline-safe index.html with zero external font/CDN links and inline theme bootstrap', () => {
    const html = fs.readFileSync(path.join(WEB_ROOT, 'index.html'), 'utf8');
    assert.ok(!/fonts\.googleapis\.com/i.test(html), 'Must not load Google Fonts');
    assert.ok(!/fonts\.gstatic\.com/i.test(html), 'Must not reference gstatic fonts');
    assert.ok(!/<link[^>]+href=["']https?:\/\//i.test(html), 'Must have zero external <link> tags');
    assert.ok(!/<script[^>]+src=["']https?:\/\//i.test(html), 'Must have zero external <script> tags');
    assert.ok(/localStorage\.getItem\(['"]of_theme['"]\)/.test(html), 'Must inline theme bootstrap script');
    assert.ok(/classList\.(add|remove)\(['"]dark['"]\)/.test(html), 'Must apply dark class before paint');
  });

  it('disables production sourcemaps in vite.config.ts and emits zero .map files in dist', () => {
    const viteCfg = fs.readFileSync(path.join(WEB_ROOT, 'vite.config.ts'), 'utf8');
    assert.match(viteCfg, /sourcemap\s*:\s*false/, 'vite.config.ts must explicitly set sourcemap: false');
    assert.match(viteCfg, /manualChunks/, 'vite.config.ts should split vendor chunks');

    const distDir = path.join(WEB_ROOT, 'dist');
    if (fs.existsSync(distDir)) {
      const walk = (dir: string): string[] =>
        fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
          const full = path.join(dir, entry.name);
          return entry.isDirectory() ? walk(full) : [full];
        });
      const maps = walk(distDir).filter((f) => f.endsWith('.map'));
      assert.equal(maps.length, 0, `Found unexpected source maps: ${maps.join(', ')}`);
    }
  });

  it('keeps auth/CSRF tokens strictly out of localStorage/sessionStorage in web source', () => {
    const clientSrc = fs.readFileSync(path.join(WEB_ROOT, 'src', 'api', 'client.ts'), 'utf8');
    assert.ok(!/localStorage\./.test(clientSrc), 'api/client.ts must not access localStorage');
    assert.ok(!/sessionStorage\./.test(clientSrc), 'api/client.ts must not access sessionStorage');
    assert.match(clientSrc, /credentials:\s*'include'/, 'api/client.ts must send session cookies');
    assert.match(clientSrc, /X-CSRF-Token/i, 'api/client.ts must send in-memory X-CSRF-Token');
    assert.match(clientSrc, /const API_BASE = '\/api\/v1'/, 'api/client.ts must target /api/v1');

    const ctxSrc = fs.readFileSync(
      path.join(WEB_ROOT, 'src', 'context', 'PlatformContext.tsx'),
      'utf8',
    );
    assert.ok(!/localStorage\.setItem\(['"](token|csrf|auth|jwt|session)/i.test(ctxSrc));
  });
});

describe('@omnifactory/web API client CSRF, envelope & error handling', () => {
  const originalFetch = globalThis.fetch;
  let capturedCalls: Array<{ url: string; init: RequestInit }> = [];

  beforeEach(() => {
    capturedCalls = [];
    setCsrfToken(null);
    setUnauthorizedHandler(null);
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    setCsrfToken(null);
    setUnauthorizedHandler(null);
  });

  it('attaches X-CSRF-Token on mutating requests and captures token on login', async () => {
    globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
      capturedCalls.push({ url: String(url), init: init ?? {} });
      if (String(url).endsWith('/auth/login')) {
        return new Response(
          JSON.stringify({
            user: { id: 'u1', username: 'admin', displayName: '管理员', role: 'admin', status: 'active' },
            permissions: [...ALL_PERMISSIONS],
            csrfToken: 'csrf-mem-token-123',
            appMode: 'demo',
            featureFlags: {},
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify({ ok: true, deleted: true, id: 'r1' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    await api.login('admin', 'Admin@123456');
    assert.equal(getCsrfToken(), 'csrf-mem-token-123');

    await api.deleteSystemRecord('MES', 'rec-1');
    const delCall = capturedCalls.find((c) => c.url.includes('/systems/MES/records/rec-1'));
    assert.ok(delCall, 'Expected DELETE call');
    assert.equal(delCall.init.credentials, 'include');
    const headers = new Headers(delCall.init.headers as HeadersInit);
    assert.equal(headers.get('x-csrf-token'), 'csrf-mem-token-123');
  });

  it('omits X-CSRF-Token on GET requests and unwraps ApiError envelope cleanly', async () => {
    setCsrfToken('csrf-get-check');
    let unauthorizedCalled = 0;
    setUnauthorizedHandler(() => {
      unauthorizedCalled += 1;
    });

    globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
      capturedCalls.push({ url: String(url), init: init ?? {} });
      return new Response(
        JSON.stringify({
          error: { code: 'AUTH_REQUIRED', message: '请先登录', requestId: 'req-xyz-42' },
          code: 'AUTH_REQUIRED',
          message: '请先登录',
          requestId: 'req-xyz-42',
        }),
        { status: 401, headers: { 'Content-Type': 'application/json', 'X-Request-Id': 'req-xyz-42' } },
      );
    }) as typeof fetch;

    await assert.rejects(
      () => api.getWorkspace(),
      (err: unknown) => {
        assert.ok(err instanceof ApiError);
        assert.equal(err.status, 401);
        assert.equal(err.code, 'AUTH_REQUIRED');
        assert.equal(err.requestId, 'req-xyz-42');
        return true;
      },
    );

    assert.equal(unauthorizedCalled, 1);
    const getCall = capturedCalls[0];
    const headers = new Headers(getCall.init.headers as HeadersInit);
    assert.equal(headers.get('x-csrf-token'), null);
  });

  it('executes proposals strictly by cardId and never submits raw card payload', async () => {
    setCsrfToken('csrf-exec-check');
    globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
      capturedCalls.push({ url: String(url), init: init ?? {} });
      return new Response(JSON.stringify({ success: true, result: 'ok' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    await api.executeProposal('prop-123', 'idem-abc-999');
    const call = capturedCalls[0];
    assert.equal(call.url, '/api/v1/ai/actions/execute');
    const headers = new Headers(call.init.headers as HeadersInit);
    assert.equal(headers.get('x-csrf-token'), 'csrf-exec-check');
    const parsedBody = JSON.parse(String(call.init.body)) as Record<string, unknown>;
    assert.equal(parsedBody.cardId, 'prop-123');
    assert.equal(parsedBody.card, undefined);
    assert.equal(parsedBody.actionCard, undefined);
  });

  it('uses relative /api/v1 base without hardcoded localhost hostnames', () => {
    const clientSrc = fs.readFileSync(path.join(WEB_ROOT, 'src', 'api', 'client.ts'), 'utf8');
    assert.ok(!/http:\/\/localhost:3001/.test(clientSrc));
    assert.ok(!/http:\/\/127\.0\.0\.1:3001/.test(clientSrc));
  });

  it('wraps App in ErrorBoundary and lazy-loads all major route pages', () => {
    const appSrc = fs.readFileSync(path.join(WEB_ROOT, 'src', 'App.tsx'), 'utf8');
    assert.match(appSrc, /ErrorBoundary/);
    assert.match(appSrc, /React\.lazy|lazy\(/);
    assert.match(appSrc, /Suspense/);
    assert.match(appSrc, /AdminPage/);
    assert.match(appSrc, /LoginPage/);
  });

  it('sanitizes telemetry endpoint usage and never reads cookies/passwords', () => {
    const telSrc = fs.readFileSync(path.join(WEB_ROOT, 'src', 'observability', 'telemetry.ts'), 'utf8');
    assert.match(telSrc, /\/telemetry\/client-error/);
    assert.ok(!/document\.cookie/.test(telSrc));
    assert.ok(!/localStorage\.getItem\(['"](password|token|apiKey)/i.test(telSrc));
  });

  it('keeps LoginPage demo credentials hidden outside demo mode', () => {
    const loginSrc = fs.readFileSync(path.join(WEB_ROOT, 'src', 'pages', 'LoginPage.tsx'), 'utf8');
    assert.match(loginSrc, /appMode\s*===\s*'demo'/);
  });

  it('clears in-memory CSRF token on logout', async () => {
    setCsrfToken('csrf-logout-test');
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })) as typeof fetch;

    await api.logout();
    assert.equal(getCsrfToken(), null);
  });

  it('does not expose hardcoded demo IDs in SystemSpecificWidgets or LineageGraph', () => {
    const widgets = fs.readFileSync(
      path.join(WEB_ROOT, 'src', 'components', 'SystemSpecificWidgets.tsx'),
      'utf8',
    );
    const lineage = fs.readFileSync(
      path.join(WEB_ROOT, 'src', 'components', 'LineageGraph.tsx'),
      'utf8',
    );
    for (const seedId of ['SO-2026-100', 'RM-CTRL-202604A', 'FQC-HOLD-5', 'WO-70']) {
      assert.ok(!widgets.includes(seedId), `SystemSpecificWidgets must not hardcode ${seedId}`);
      assert.ok(!lineage.includes(seedId), `LineageGraph must not hardcode ${seedId}`);
    }
  });
});
