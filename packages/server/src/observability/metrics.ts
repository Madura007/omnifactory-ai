import { monitorEventLoopDelay } from 'node:perf_hooks';

interface DurationStat {
  count: number;
  sumMs: number;
  buckets: Map<number, number>;
}

const HTTP_BUCKETS = [5, 10, 25, 50, 100, 250, 500, 1000, 2500, 5000, Infinity];
const DB_BUCKETS = [1, 2, 5, 10, 25, 50, 100, 250, 1000, Infinity];

function escapeLabel(v: string): string {
  return v.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n');
}

function labelKey(labels: Record<string, string>): string {
  return Object.entries(labels)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${k}="${escapeLabel(v)}"`)
    .join(',');
}

function createDurationTracker(bucketDefs: number[]): {
  observe(labels: Record<string, string>, ms: number): void;
  render(metricName: string, help: string): string[];
} {
  const series = new Map<string, DurationStat>();
  return {
    observe(labels, ms) {
      const key = labelKey(labels);
      let stat = series.get(key);
      if (!stat) {
        stat = { count: 0, sumMs: 0, buckets: new Map(bucketDefs.map((b) => [b, 0])) };
        series.set(key, stat);
      }
      stat.count += 1;
      stat.sumMs += ms;
      for (const b of bucketDefs) {
        if (ms <= b) {
          stat.buckets.set(b, (stat.buckets.get(b) ?? 0) + 1);
        }
      }
    },
    render(metricName, help) {
      const lines = [`# HELP ${metricName} ${help}`, `# TYPE ${metricName} histogram`];
      for (const [k, stat] of series.entries()) {
        const prefix = k ? `${k},` : '';
        for (const b of bucketDefs) {
          const le = b === Infinity ? '+Inf' : String(b);
          lines.push(`${metricName}_bucket{${prefix}le="${le}"} ${stat.buckets.get(b) ?? 0}`);
        }
        lines.push(`${metricName}_sum{${k}} ${stat.sumMs.toFixed(3)}`);
        lines.push(`${metricName}_count{${k}} ${stat.count}`);
      }
      return lines;
    },
  };
}

class CounterMetric {
  private values = new Map<string, number>();

  inc(labels: Record<string, string> = {}, by = 1): void {
    const key = labelKey(labels);
    this.values.set(key, (this.values.get(key) ?? 0) + by);
  }

  render(name: string, help: string): string[] {
    const lines = [`# HELP ${name} ${help}`, `# TYPE ${name} counter`];
    if (this.values.size === 0) {
      lines.push(`${name} 0`);
      return lines;
    }
    for (const [k, v] of this.values.entries()) {
      lines.push(k ? `${name}{${k}} ${v}` : `${name} ${v}`);
    }
    return lines;
  }
}

const httpRequestsTotal = new CounterMetric();
const outboxJobsTotal = new CounterMetric();
const aiCallsTotal = new CounterMetric();
const aiDegradationsTotal = new CounterMetric();
const authFailuresTotal = new CounterMetric();

const httpDuration = createDurationTracker(HTTP_BUCKETS);
const dbDuration = createDurationTracker(DB_BUCKETS);

const loopHistogram = monitorEventLoopDelay({ resolution: 20 });
loopHistogram.enable();

export const metrics = {
  recordHttpRequest(method: string, route: string, status: number, durationMs: number): void {
    const statusClass = `${Math.floor(status / 100)}xx`;
    httpRequestsTotal.inc({ method, route, status: String(status), status_class: statusClass });
    httpDuration.observe({ method, route }, durationMs);
  },

  recordDbQuery(operation: string, durationMs: number): void {
    dbDuration.observe({ operation }, durationMs);
  },

  incOutboxJob(status: string, adapter = 'http_erp'): void {
    outboxJobsTotal.inc({ status, adapter });
  },

  incAiCall(provider: string, outcome: string): void {
    aiCallsTotal.inc({ provider, outcome });
  },

  incAiDegradation(reason: string): void {
    aiDegradationsTotal.inc({ reason });
  },

  incAuthFailure(reason: string): void {
    authFailuresTotal.inc({ reason });
  },

  getEventLoopLagMs(): number {
    return Number((loopHistogram.percentile(95) / 1e6).toFixed(3));
  },

  renderPrometheus(): string {
    const lagMs = metrics.getEventLoopLagMs();
    const lines = [
      ...httpRequestsTotal.render('http_requests_total', 'Total HTTP requests processed.'),
      ...httpDuration.render('http_request_duration_ms', 'HTTP request latency in milliseconds.'),
      ...dbDuration.render('db_query_duration_ms', 'SQLite query latency in milliseconds.'),
      ...outboxJobsTotal.render('outbox_jobs_total', 'Outbox job transitions by status.'),
      ...aiCallsTotal.render('ai_calls_total', 'Total AI orchestration calls.'),
      ...aiDegradationsTotal.render('ai_degradations_total', 'AI gateway degradations to builtin.'),
      ...authFailuresTotal.render('auth_failures_total', 'Authentication and authorization failures.'),
      '# HELP event_loop_lag_ms Event loop delay p95 in milliseconds.',
      '# TYPE event_loop_lag_ms gauge',
      `event_loop_lag_ms ${lagMs}`,
    ];
    return `${lines.join('\n')}\n`;
  },
};
