const APP_VERSION = '1.0.0';
const ENDPOINT = '/api/v1/telemetry/client-error';
const MAX_REPORTS_PER_SESSION = 20;

let installed = false;
let reportCount = 0;

export interface ClientErrorReport {
  message: string;
  stack?: string;
  route: string;
  appVersion: string;
  requestId?: string;
  source?: string;
  vitals?: {
    lcp?: number;
    cls?: number;
    inp?: number;
  };
}

function sanitizeText(input: unknown, maxLen: number): string {
  const raw = typeof input === 'string' ? input : String(input ?? 'unknown');
  // Redact obvious mobile numbers, emails, and bearer/key fragments
  return raw
    .replace(/1[3-9]\d{9}/g, '1******')
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[redacted-email]')
    .replace(/sk-[A-Za-z0-9_-]{8,}/g, '[redacted-key]')
    .slice(0, maxLen);
}

export function reportTelemetry(payload: Omit<ClientErrorReport, 'route' | 'appVersion'>): void {
  if (typeof window === 'undefined' || reportCount >= MAX_REPORTS_PER_SESSION) {
    return;
  }
  reportCount += 1;

  const body: ClientErrorReport = {
    message: sanitizeText(payload.message, 500),
    stack: payload.stack ? sanitizeText(payload.stack, 1500) : undefined,
    route: window.location.pathname.slice(0, 200),
    appVersion: APP_VERSION,
    requestId: payload.requestId,
    source: payload.source,
    vitals: payload.vitals,
  };

  try {
    const serialized = JSON.stringify(body);
    if (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
      const blob = new Blob([serialized], { type: 'application/json' });
      const sent = navigator.sendBeacon(ENDPOINT, blob);
      if (sent) return;
    }
    void fetch(ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      keepalive: true,
      body: serialized,
    }).catch(() => {
      // Never loop or surface telemetry transport errors
    });
  } catch {
    // Silent by design
  }
}

export function initTelemetry(): void {
  if (typeof window === 'undefined' || installed) return;
  installed = true;

  window.addEventListener('error', (event) => {
    const err = event.error as Error | undefined;
    reportTelemetry({
      message: err?.message || event.message || 'Unhandled window error',
      stack: err?.stack,
      source: 'window.error',
    });
  });

  window.addEventListener('unhandledrejection', (event) => {
    const reason = event.reason as
      { message?: string; stack?: string; requestId?: string } | string;
    const message =
      typeof reason === 'string' ? reason : reason?.message || 'Unhandled promise rejection';
    reportTelemetry({
      message,
      stack: typeof reason === 'object' ? reason?.stack : undefined,
      requestId: typeof reason === 'object' ? reason?.requestId : undefined,
      source: 'unhandledrejection',
    });
  });

  if (typeof PerformanceObserver === 'undefined') return;

  const vitals: { lcp?: number; cls?: number; inp?: number } = {};
  let clsSum = 0;

  try {
    const lcpObs = new PerformanceObserver((list) => {
      const entries = list.getEntries();
      const last = entries[entries.length - 1];
      if (last) vitals.lcp = Math.round(last.startTime);
    });
    lcpObs.observe({ type: 'largest-contentful-paint', buffered: true });
  } catch {
    // Unsupported metric
  }

  try {
    const clsObs = new PerformanceObserver((list) => {
      for (const entry of list.getEntries() as Array<
        PerformanceEntry & { value?: number; hadRecentInput?: boolean }
      >) {
        if (!entry.hadRecentInput && typeof entry.value === 'number') {
          clsSum += entry.value;
          vitals.cls = Number(clsSum.toFixed(4));
        }
      }
    });
    clsObs.observe({ type: 'layout-shift', buffered: true });
  } catch {
    // Unsupported metric
  }

  try {
    const inpObs = new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        if (entry.duration > (vitals.inp ?? 0)) {
          vitals.inp = Math.round(entry.duration);
        }
      }
    });
    inpObs.observe({ type: 'event', buffered: true });
  } catch {
    // Unsupported metric
  }

  window.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden' && (vitals.lcp || vitals.cls || vitals.inp)) {
      reportTelemetry({
        message: 'web-vitals',
        source: 'vitals',
        vitals: { ...vitals },
      });
    }
  });
}
