import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AppMode } from '@omnifactory/shared';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const SERVER_ROOT = path.resolve(__dirname, '..', '..');

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export interface AppConfig {
  appMode: AppMode;
  nodeEnv: string;
  port: number;
  host: string;
  dbPath: string;
  corsOrigins: string[];
  sessionSecret: string;
  encryptionKey: string;
  featureByokEnabled: boolean;
  featureOutboundPosting: boolean;
  llmAllowedHosts: string[];
  llmDailyQuota: number;
  erpInboundUrl?: string;
  erpOutboundUrl?: string;
  erpApiKey?: string;
  backupDir: string;
  backupEncryptionKey?: string;
  backupRetentionDays: number;
  metricsToken?: string;
  logLevel: LogLevel;
  bootstrapAdminPassword?: string;
  allowInsecureLocalLlm: boolean;
  sessionTtlMs: number;
}

export function assertNodeVersion(minMajor = 22, minMinor = 5): void {
  const raw = process.versions.node;
  const [majorStr = '0', minorStr = '0'] = raw.split('.');
  const major = Number(majorStr);
  const minor = Number(minorStr);
  if (
    !Number.isFinite(major) ||
    !Number.isFinite(minor) ||
    major < minMajor ||
    (major === minMajor && minor < minMinor)
  ) {
    throw new Error(
      `UNSUPPORTED_NODE_VERSION: OmniFactory AI requires Node.js >= ${minMajor}.${minMinor}.0 (detected ${raw}).`,
    );
  }
}

export function parseCorsOrigins(raw?: string): string[] {
  if (!raw || !raw.trim()) return [];
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

function parseBoolean(raw: string | undefined, fallback: boolean): boolean {
  if (raw === undefined || raw.trim() === '') return fallback;
  const lower = raw.trim().toLowerCase();
  if (lower === 'true' || lower === '1' || lower === 'yes') return true;
  if (lower === 'false' || lower === '0' || lower === 'no') return false;
  return fallback;
}

function parseLogLevel(raw?: string): LogLevel {
  const lower = (raw ?? 'info').trim().toLowerCase();
  if (lower === 'debug' || lower === 'info' || lower === 'warn' || lower === 'error') {
    return lower;
  }
  return 'info';
}

function parseMode(envMode?: string, nodeEnv?: string): AppMode {
  const normalized = (envMode ?? '').trim().toLowerCase();
  if (normalized === 'production' || normalized === 'prod') return 'production';
  if (normalized === 'demo' || normalized === 'development' || normalized === 'dev') return 'demo';
  return (nodeEnv ?? '').trim().toLowerCase() === 'production' ? 'production' : 'demo';
}

function parseCommaList(raw?: string): string[] {
  if (!raw || !raw.trim()) return [];
  return raw
    .split(',')
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean);
}

export function loadConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  assertNodeVersion(22, 5);

  const env = process.env;
  const nodeEnv = overrides.nodeEnv ?? env.NODE_ENV ?? 'development';
  const appMode = overrides.appMode ?? parseMode(env.APP_MODE, nodeEnv);
  const isProd = appMode === 'production';

  const featureByokEnabled =
    overrides.featureByokEnabled ?? parseBoolean(env.FEATURE_BYOK_ENABLED, false);
  const featureOutboundPosting =
    overrides.featureOutboundPosting ?? parseBoolean(env.FEATURE_OUTBOUND_POSTING, false);

  const rawSessionSecret = overrides.sessionSecret ?? env.SESSION_SECRET ?? '';
  if (isProd && rawSessionSecret.length < 32) {
    throw new Error(
      'CONFIG_VALIDATION_ERROR: SESSION_SECRET is required and must be at least 32 characters when APP_MODE=production.',
    );
  }
  const sessionSecret = rawSessionSecret || crypto.randomBytes(32).toString('hex');

  const rawEncryptionKey = overrides.encryptionKey ?? env.ENCRYPTION_KEY ?? '';
  if (isProd && featureByokEnabled && rawEncryptionKey.length < 32) {
    throw new Error(
      'CONFIG_VALIDATION_ERROR: ENCRYPTION_KEY is required (min 32 characters) when APP_MODE=production and FEATURE_BYOK_ENABLED=true.',
    );
  }
  const encryptionKey = rawEncryptionKey || crypto.randomBytes(32).toString('hex');

  const corsOrigins = overrides.corsOrigins ?? parseCorsOrigins(env.CORS_ORIGIN);
  const llmAllowedHosts = overrides.llmAllowedHosts ?? parseCommaList(env.LLM_ALLOWED_HOSTS);

  const port = Number(overrides.port ?? env.PORT ?? 3001);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error(`CONFIG_VALIDATION_ERROR: Invalid PORT "${String(overrides.port ?? env.PORT)}".`);
  }

  const llmDailyQuota = Math.max(
    0,
    Number(overrides.llmDailyQuota ?? env.LLM_DAILY_QUOTA ?? 200),
  );
  const backupRetentionDays = Math.max(
    1,
    Number(overrides.backupRetentionDays ?? env.BACKUP_RETENTION_DAYS ?? 7),
  );

  const dbPath =
    overrides.dbPath ?? (env.DB_PATH || path.join(SERVER_ROOT, 'data', 'omnifactory.db'));

  const backupDir = overrides.backupDir ?? (env.BACKUP_DIR || path.join(SERVER_ROOT, 'backups'));

  const sessionTtlMs = overrides.sessionTtlMs ?? 8 * 60 * 60 * 1000;

  return {
    appMode,
    nodeEnv,
    port,
    host: overrides.host ?? env.HOST ?? '0.0.0.0',
    dbPath,
    corsOrigins,
    sessionSecret,
    encryptionKey,
    featureByokEnabled,
    featureOutboundPosting,
    llmAllowedHosts,
    llmDailyQuota: Number.isFinite(llmDailyQuota) ? llmDailyQuota : 200,
    erpInboundUrl: overrides.erpInboundUrl ?? (env.ERP_INBOUND_URL?.trim() || undefined),
    erpOutboundUrl: overrides.erpOutboundUrl ?? (env.ERP_OUTBOUND_URL?.trim() || undefined),
    erpApiKey: overrides.erpApiKey ?? (env.ERP_API_KEY?.trim() || undefined),
    backupDir,
    backupEncryptionKey:
      overrides.backupEncryptionKey ?? (env.BACKUP_ENCRYPTION_KEY?.trim() || undefined),
    backupRetentionDays: Number.isFinite(backupRetentionDays) ? backupRetentionDays : 7,
    metricsToken: overrides.metricsToken ?? (env.METRICS_TOKEN?.trim() || undefined),
    logLevel: overrides.logLevel ?? parseLogLevel(env.LOG_LEVEL),
    bootstrapAdminPassword:
      overrides.bootstrapAdminPassword ?? (env.BOOTSTRAP_ADMIN_PASSWORD || undefined),
    allowInsecureLocalLlm:
      overrides.allowInsecureLocalLlm ??
      (!isProd && parseBoolean(env.ALLOW_INSECURE_LOCAL_LLM, false)),
    sessionTtlMs,
  };
}
