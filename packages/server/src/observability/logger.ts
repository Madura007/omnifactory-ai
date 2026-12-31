import type { LogLevel } from '../config/env.js';

const LEVEL_RANK: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
};

const SENSITIVE_KEY_RE =
  /(password|passwd|apikey|api_key|secret|token|authorization|cookie|set-cookie|encryptionkey|sessionsecret|credential)/i;
const MOBILE_RE = /\b(1\d{2})\d{4}(\d{4})\b/g;

let activeLevel: LogLevel = 'info';

export function setLogLevel(level: LogLevel): void {
  activeLevel = level;
}

export function getLogLevel(): LogLevel {
  return activeLevel;
}

export function redactString(input: string): string {
  return input
    .replace(MOBILE_RE, '$1****$2')
    .replace(/\b(sk-[A-Za-z0-9_-]{8,})\b/g, '[REDACTED_KEY]')
    .replace(/\b(of_sa_[A-Za-z0-9_-]{8,})\b/g, '[REDACTED_SA_KEY]');
}

export function redactValue(value: unknown, depth = 0): unknown {
  if (depth > 6) return '[MAX_DEPTH]';
  if (value === null || value === undefined) return value;
  if (typeof value === 'string') return redactString(value);
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (value instanceof Error) {
    return {
      name: value.name,
      message: redactString(value.message),
      ...(activeLevel === 'debug' && value.stack ? { stack: redactString(value.stack) } : {}),
    };
  }
  if (Array.isArray(value)) {
    return value.slice(0, 50).map((item) => redactValue(item, depth + 1));
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEY_RE.test(k)) {
        out[k] = '[REDACTED]';
      } else {
        out[k] = redactValue(v, depth + 1);
      }
    }
    return out;
  }
  return String(value);
}

export interface LogContext {
  requestId?: string;
  userId?: string;
  tenantId?: string;
  [key: string]: unknown;
}

function writeLog(level: LogLevel, message: string, context?: LogContext): void {
  if (LEVEL_RANK[level] < LEVEL_RANK[activeLevel]) return;
  const entry = {
    ts: new Date().toISOString(),
    level,
    msg: redactString(message),
    ...(context ? (redactValue(context) as Record<string, unknown>) : {}),
  };
  const line = JSON.stringify(entry);
  if (level === 'error' || level === 'warn') {
    process.stderr.write(`${line}\n`);
  } else {
    process.stdout.write(`${line}\n`);
  }
}

export const logger = {
  debug(msg: string, ctx?: LogContext): void {
    writeLog('debug', msg, ctx);
  },
  info(msg: string, ctx?: LogContext): void {
    writeLog('info', msg, ctx);
  },
  warn(msg: string, ctx?: LogContext): void {
    writeLog('warn', msg, ctx);
  },
  error(msg: string, ctx?: LogContext): void {
    writeLog('error', msg, ctx);
  },
};
