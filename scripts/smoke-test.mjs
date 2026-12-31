#!/usr/bin/env node
/**
 * OmniFactory AI — Post-Deploy / Post-Rollback Smoke Test Script
 * Uses ONLY Node.js built-ins (native fetch).
 *
 * Usage:
 *   node scripts/smoke-test.mjs --url http://127.0.0.1:3001 [--username admin --password <pwd>]
 */

function parseArgs(argv) {
  const args = {};
  for (let i = 2; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith('--')) continue;
    const key = token.slice(2);
    const next = argv[i + 1];
    if (next !== undefined && !next.startsWith('--')) {
      args[key] = next;
      i += 1;
    } else {
      args[key] = true;
    }
  }
  return args;
}

function extractCookieHeader(headers) {
  if (typeof headers.getSetCookie === 'function') {
    return headers
      .getSetCookie()
      .map((entry) => entry.split(';')[0])
      .filter(Boolean)
      .join('; ');
  }
  const single = headers.get('set-cookie');
  return single ? single.split(';')[0] : '';
}

async function runCheck(checks, name, fn) {
  const startedAt = Date.now();
  try {
    const detail = await fn();
    checks.push({ name, ok: true, durationMs: Date.now() - startedAt, detail });
    return true;
  } catch (error) {
    checks.push({
      name,
      ok: false,
      durationMs: Date.now() - startedAt,
      error: error instanceof Error ? error.message : String(error),
    });
    return false;
  }
}

async function main() {
  const args = parseArgs(process.argv);
  const baseUrl = String(args.url || 'http://127.0.0.1:3001').replace(/\/+$/, '');
  const username = typeof args.username === 'string' ? args.username : '';
  const password = typeof args.password === 'string' ? args.password : '';
  const checks = [];

  await runCheck(checks, 'health_live', async () => {
    const res = await fetch(`${baseUrl}/api/health/live`);
    if (res.status !== 200) throw new Error(`Expected 200, got ${res.status}`);
    return { status: res.status };
  });

  await runCheck(checks, 'health_ready', async () => {
    const res = await fetch(`${baseUrl}/api/health/ready`);
    if (res.status !== 200) throw new Error(`Expected 200, got ${res.status}`);
    return { status: res.status };
  });

  await runCheck(checks, 'workspace_unauthenticated_401', async () => {
    const res = await fetch(`${baseUrl}/api/v1/workspace`);
    if (res.status !== 401) throw new Error(`Expected 401, got ${res.status}`);
    return { status: res.status };
  });

  if (username && password) {
    let cookie = '';
    let csrfToken = '';

    const loginOk = await runCheck(checks, 'auth_login', async () => {
      const res = await fetch(`${baseUrl}/api/v1/auth/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ username, password }),
      });
      if (res.status !== 200) throw new Error(`Expected 200, got ${res.status}`);
      const body = await res.json();
      cookie = extractCookieHeader(res.headers);
      csrfToken = body?.csrfToken || '';
      if (!cookie) throw new Error('Missing Set-Cookie session header');
      if (!csrfToken) throw new Error('Missing csrfToken in login response');
      return { status: res.status, hasCookie: true, hasCsrf: true };
    });

    if (loginOk) {
      await runCheck(checks, 'auth_me', async () => {
        const res = await fetch(`${baseUrl}/api/v1/auth/me`, {
          headers: { cookie, 'x-csrf-token': csrfToken },
        });
        if (res.status !== 200) throw new Error(`Expected 200, got ${res.status}`);
        return { status: res.status };
      });

      await runCheck(checks, 'systems_list', async () => {
        const res = await fetch(`${baseUrl}/api/v1/systems`, {
          headers: { cookie, 'x-csrf-token': csrfToken },
        });
        if (res.status !== 200) throw new Error(`Expected 200, got ${res.status}`);
        return { status: res.status };
      });

      // Best-effort logout to avoid leaving stray sessions
      await runCheck(checks, 'auth_logout', async () => {
        const res = await fetch(`${baseUrl}/api/v1/auth/logout`, {
          method: 'POST',
          headers: { cookie, 'x-csrf-token': csrfToken },
        });
        if (res.status !== 200) throw new Error(`Expected 200, got ${res.status}`);
        return { status: res.status };
      });
    }
  }

  const failed = checks.filter((c) => !c.ok);
  const report = {
    ok: failed.length === 0,
    url: baseUrl,
    totalChecks: checks.length,
    passed: checks.length - failed.length,
    failed: failed.length,
    checks,
  };

  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  if (failed.length > 0) {
    process.exit(1);
  }
}

main().catch((error) => {
  process.stderr.write(
    `${JSON.stringify(
      {
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      },
      null,
      2,
    )}\n`,
  );
  process.exit(1);
});
