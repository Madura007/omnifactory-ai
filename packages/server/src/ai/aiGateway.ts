import dns from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import type { AppConfig } from '../config/env.js';
import { logger } from '../observability/logger.js';
import { metrics } from '../observability/metrics.js';
import { decryptSecret, isEncryptedEnvelope } from '../services/cryptoEnvelope.js';

export interface AiUsageRecord {
  tenantId: string;
  userId?: string;
  provider: string;
  model: string;
  promptTokens: number;
  completionTokens: number;
  latencyMs: number;
  degraded: boolean;
  degradeReason?: string;
}

export interface AiUsageStore {
  getDailyUsageCount(tenantId: string): number;
  recordUsage(entry: AiUsageRecord): void;
}

export interface ValidatedLlmUrl {
  url: URL;
  hostname: string;
  resolvedAddress: string;
  resolvedFamily: 4 | 6;
}

export class AiGatewayError extends Error {
  readonly code: string;
  readonly degradeReason: string;
  readonly status?: number;

  constructor(code: string, message: string, degradeReason?: string, status?: number) {
    super(message);
    this.name = 'AiGatewayError';
    this.code = code;
    this.degradeReason = degradeReason ?? code;
    this.status = status;
  }
}

const MAX_INFLIGHT_CALLS = 5;
const CIRCUIT_FAILURE_THRESHOLD = 3;
const CIRCUIT_OPEN_MS = 60_000;
const MAX_RESPONSE_BYTES = 1_048_576; // 1 MB cap

interface CircuitState {
  consecutiveFailures: number;
  openedUntil: number;
}

const circuitState: CircuitState = {
  consecutiveFailures: 0,
  openedUntil: 0,
};

let inFlightCount = 0;

export function getAiGatewayStatus(quotaUsedToday?: number, dailyQuota?: number) {
  const now = Date.now();
  const circuitOpen = circuitState.openedUntil > now;
  return {
    inFlight: inFlightCount,
    maxInFlight: MAX_INFLIGHT_CALLS,
    circuitOpen,
    consecutiveFailures: circuitState.consecutiveFailures,
    circuitRetryAfterSec: circuitOpen ? Math.ceil((circuitState.openedUntil - now) / 1000) : 0,
    ...(quotaUsedToday !== undefined ? { quotaUsedToday } : {}),
    ...(dailyQuota !== undefined ? { dailyQuota } : {}),
  };
}

export function resetAiGatewayCircuitForTests(): void {
  circuitState.consecutiveFailures = 0;
  circuitState.openedUntil = 0;
  inFlightCount = 0;
}

function ipv4ToInt(ip: string): number {
  const parts = ip.split('.').map((p) => Number(p));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return -1;
  }
  return (((parts[0] << 24) >>> 0) + (parts[1] << 16) + (parts[2] << 8) + parts[3]) >>> 0;
}

function inCidrV4(ipInt: number, baseIp: string, prefixLen: number): boolean {
  const baseInt = ipv4ToInt(baseIp);
  if (ipInt < 0 || baseInt < 0) return false;
  const mask = prefixLen === 0 ? 0 : (0xffffffff << (32 - prefixLen)) >>> 0;
  return (ipInt & mask) === (baseInt & mask);
}

export function isPrivateOrReservedIp(rawIp: string): boolean {
  const ip = rawIp.trim().toLowerCase();

  // Check IPv4-mapped IPv6 addresses (e.g. ::ffff:127.0.0.1)
  if (ip.startsWith('::ffff:')) {
    const mapped = ip.slice('::ffff:'.length);
    if (net.isIPv4(mapped)) {
      return isPrivateOrReservedIp(mapped);
    }
  }

  if (net.isIPv4(ip)) {
    const ipInt = ipv4ToInt(ip);
    if (ipInt < 0) return true;
    const blockedRanges: Array<[string, number]> = [
      ['0.0.0.0', 8],
      ['10.0.0.0', 8],
      ['100.64.0.0', 10], // CGNAT
      ['127.0.0.0', 8], // Loopback
      ['169.254.0.0', 16], // Link-local & cloud metadata (169.254.169.254)
      ['172.16.0.0', 12], // RFC1918
      ['192.0.0.0', 24],
      ['192.0.2.0', 24],
      ['192.168.0.0', 16], // RFC1918
      ['198.18.0.0', 15],
      ['198.51.100.0', 24],
      ['203.0.113.0', 24],
      ['224.0.0.0', 4], // Multicast
      ['240.0.0.0', 4], // Reserved
    ];
    return blockedRanges.some(([base, len]) => inCidrV4(ipInt, base, len));
  }

  if (net.isIPv6(ip)) {
    if (ip === '::' || ip === '::1') return true;
    // IPv6 ULA fc00::/7
    if (ip.startsWith('fc') || ip.startsWith('fd')) return true;
    // Link-local fe80::/10
    if (/^fe[89ab]/i.test(ip)) return true;
    // Multicast ff00::/8
    if (ip.startsWith('ff')) return true;
    return false;
  }

  return true;
}

function isHostAllowed(hostname: string, allowlist: string[], appMode: AppConfig['appMode']): boolean {
  const host = hostname.toLowerCase();
  if (allowlist.length === 0) {
    // Default deny arbitrary hosts in production
    return appMode !== 'production';
  }
  return allowlist.some((entry) => {
    const clean = entry.trim().toLowerCase();
    if (!clean) return false;
    if (clean.startsWith('*.')) {
      const suffix = clean.slice(1); // '.example.com'
      return host.endsWith(suffix) && host.length > suffix.length;
    }
    return host === clean;
  });
}

function isLocalhostName(hostname: string): boolean {
  const h = hostname.toLowerCase();
  return h === 'localhost' || h === '127.0.0.1' || h === '::1' || h === '[::1]';
}

export async function validateLlmEndpointUrl(
  rawUrl: string,
  config: AppConfig,
): Promise<ValidatedLlmUrl> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new AiGatewayError('SSRF_INVALID_URL', '无效的模型服务 URL', 'invalid_url');
  }

  if (parsed.username || parsed.password) {
    throw new AiGatewayError('SSRF_CREDENTIALS_FORBIDDEN', 'URL 不允许包含内嵌凭据', 'invalid_url');
  }

  const allowLocalTest =
    config.allowInsecureLocalLlm && config.appMode !== 'production' && isLocalhostName(parsed.hostname);

  if (parsed.protocol !== 'https:' && !(allowLocalTest && parsed.protocol === 'http:')) {
    throw new AiGatewayError('SSRF_PROTOCOL_FORBIDDEN', '模型服务 URL 必须使用 HTTPS 协议', 'ssrf_blocked');
  }

  const hostname = parsed.hostname.replace(/^\[|\]$/g, '');
  if (!allowLocalTest && !isHostAllowed(hostname, config.llmAllowedHosts, config.appMode)) {
    throw new AiGatewayError(
      'SSRF_HOST_NOT_ALLOWED',
      `模型服务域名 ${hostname} 不在 LLM_ALLOWED_HOSTS 白名单中`,
      'host_not_allowed',
    );
  }

  // Literal IP check
  if (net.isIP(hostname)) {
    if (!allowLocalTest && isPrivateOrReservedIp(hostname)) {
      throw new AiGatewayError(
        'SSRF_PRIVATE_IP_BLOCKED',
        `禁止访问内网或保留 IP 地址 (${hostname})`,
        'ssrf_blocked',
      );
    }
    return {
      url: parsed,
      hostname,
      resolvedAddress: hostname,
      resolvedFamily: net.isIPv6(hostname) ? 6 : 4,
    };
  }

  // DNS resolution & anti-rebinding check
  let records: Array<{ address: string; family: number }>;
  try {
    records = await dns.lookup(hostname, { all: true, verbatim: true });
  } catch {
    throw new AiGatewayError('LLM_DNS_FAILED', `域名解析失败: ${hostname}`, 'dns_failed');
  }

  if (!records || records.length === 0) {
    throw new AiGatewayError('LLM_DNS_EMPTY', `域名未返回有效 IP: ${hostname}`, 'dns_failed');
  }

  if (!allowLocalTest) {
    for (const rec of records) {
      if (isPrivateOrReservedIp(rec.address)) {
        throw new AiGatewayError(
          'SSRF_PRIVATE_IP_BLOCKED',
          `域名 ${hostname} 解析到受禁内网/保留地址`,
          'ssrf_blocked',
        );
      }
    }
  }

  const chosen = records[0];
  return {
    url: parsed,
    hostname,
    resolvedAddress: chosen.address,
    resolvedFamily: chosen.family === 6 ? 6 : 4,
  };
}

export function decryptStoredApiKey(
  storedKey: string | undefined,
  encryptionKey: string,
): string {
  if (!storedKey || !storedKey.trim()) return '';
  if (isEncryptedEnvelope(storedKey)) {
    try {
      return decryptSecret(storedKey, encryptionKey);
    } catch {
      logger.warn('Failed to decrypt stored LLM API key envelope');
      return '';
    }
  }
  // Legacy plaintext compatibility only in memory during migration window
  return storedKey.trim();
}

function recordFailure(): void {
  circuitState.consecutiveFailures += 1;
  if (circuitState.consecutiveFailures >= CIRCUIT_FAILURE_THRESHOLD) {
    circuitState.openedUntil = Date.now() + CIRCUIT_OPEN_MS;
    logger.warn('AI Gateway circuit breaker opened', {
      consecutiveFailures: circuitState.consecutiveFailures,
      openSeconds: CIRCUIT_OPEN_MS / 1000,
    });
  }
}

function recordSuccess(): void {
  circuitState.consecutiveFailures = 0;
  circuitState.openedUntil = 0;
}

/**
 * Executes an HTTP(S) POST request pinned to the pre-validated IP address
 * so DNS rebinding cannot happen between validation and socket connect.
 * Rejects HTTP redirects (3xx) strictly.
 */
function postPinnedJson(
  validated: ValidatedLlmUrl,
  apiKey: string,
  bodyString: string,
  timeoutMs: number,
): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const isHttps = validated.url.protocol === 'https:';
    const mod = isHttps ? https : http;
    const reqPath = `${validated.url.pathname}${validated.url.search}`;

    const req = mod.request(
      {
        hostname: validated.hostname,
        port: validated.url.port ? Number(validated.url.port) : isHttps ? 443 : 80,
        path: reqPath,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(bodyString, 'utf8'),
          Authorization: `Bearer ${apiKey}`,
        },
        lookup: (_host, _opts, cb) => {
          cb(null, validated.resolvedAddress, validated.resolvedFamily);
        },
        ...(isHttps ? { servername: validated.hostname } : {}),
        timeout: Math.max(500, timeoutMs),
      },
      (res) => {
        const status = res.statusCode ?? 0;
        if (status >= 300 && status < 400) {
          res.resume();
          reject(new AiGatewayError('SSRF_REDIRECT_BLOCKED', '禁止模型服务重定向响应', 'ssrf_redirect', status));
          return;
        }
        const chunks: Buffer[] = [];
        let totalBytes = 0;
        res.on('data', (chunk: Buffer) => {
          totalBytes += chunk.length;
          if (totalBytes > MAX_RESPONSE_BYTES) {
            req.destroy(new AiGatewayError('LLM_RESPONSE_TOO_LARGE', '模型响应超过大小限制', 'response_too_large'));
            return;
          }
          chunks.push(chunk);
        });
        res.on('end', () => {
          resolve({ status, body: Buffer.concat(chunks).toString('utf8') });
        });
      },
    );

    req.on('timeout', () => {
      req.destroy(new AiGatewayError('LLM_TIMEOUT', '模型服务请求超时', 'timeout'));
    });

    req.on('error', (err) => {
      reject(err);
    });

    req.write(bodyString);
    req.end();
  });
}

export interface GatewayCallParams {
  config: AppConfig;
  byokFlagEnabled: boolean;
  tenantId: string;
  userId?: string;
  baseUrl: string;
  apiKey: string;
  model: string;
  body: Record<string, unknown>;
  remainingBudgetMs: number;
  usageStore?: AiUsageStore;
}

export interface GatewayCallResult {
  json: unknown;
  promptTokens: number;
  completionTokens: number;
  latencyMs: number;
}

export async function callLlmThroughGateway(
  params: GatewayCallParams,
): Promise<GatewayCallResult> {
  const start = Date.now();
  const finishUsage = (
    degraded: boolean,
    degradeReason?: string,
    promptTokens = 0,
    completionTokens = 0,
  ) => {
    const latencyMs = Date.now() - start;
    if (degraded) {
      metrics.incAiDegradation(degradeReason ?? 'unknown');
      metrics.incAiCall('openai_compatible', 'degraded');
    } else {
      metrics.incAiCall('openai_compatible', 'success');
    }
    try {
      params.usageStore?.recordUsage({
        tenantId: params.tenantId,
        userId: params.userId,
        provider: 'openai_compatible',
        model: params.model,
        promptTokens,
        completionTokens,
        latencyMs,
        degraded,
        degradeReason,
      });
    } catch {
      // Never fail user request if usage log write encounters transient issue
    }
  };

  if (!params.byokFlagEnabled) {
    finishUsage(true, 'byok_disabled');
    throw new AiGatewayError('BYOK_DISABLED', '当前环境未开启外接模型 (FEATURE_BYOK_ENABLED)', 'byok_disabled');
  }

  if (Date.now() < circuitState.openedUntil) {
    finishUsage(true, 'circuit_open');
    throw new AiGatewayError('CIRCUIT_OPEN', '外接模型熔断保护开启，已降级为内置推理引擎', 'circuit_open');
  }

  if (params.config.llmDailyQuota > 0 && params.usageStore) {
    const used = params.usageStore.getDailyUsageCount(params.tenantId);
    if (used >= params.config.llmDailyQuota) {
      finishUsage(true, 'quota_exceeded');
      throw new AiGatewayError('QUOTA_EXCEEDED', '已达当日外接模型调用配额上限', 'quota_exceeded');
    }
  }

  if (inFlightCount >= MAX_INFLIGHT_CALLS) {
    finishUsage(true, 'concurrency_limit');
    throw new AiGatewayError('CONCURRENCY_LIMIT', '外接模型并发已满，已降级为内置引擎', 'concurrency_limit');
  }

  if (params.remainingBudgetMs < 500) {
    finishUsage(true, 'budget_exhausted');
    throw new AiGatewayError('BUDGET_EXHAUSTED', '模型调用总时间预算耗尽', 'timeout');
  }

  const normalizedBase = params.baseUrl.replace(/\/+$/, '');
  const endpoint = normalizedBase.endsWith('/chat/completions')
    ? normalizedBase
    : `${normalizedBase}/chat/completions`;

  let validated: ValidatedLlmUrl;
  try {
    validated = await validateLlmEndpointUrl(endpoint, params.config);
  } catch (err) {
    const gwErr = err instanceof AiGatewayError ? err : new AiGatewayError('SSRF_BLOCKED', 'URL 校验失败', 'ssrf_blocked');
    finishUsage(true, gwErr.degradeReason);
    throw gwErr;
  }

  inFlightCount += 1;
  try {
    const payloadStr = JSON.stringify({ ...params.body, model: params.model });
    const res = await postPinnedJson(validated, params.apiKey, payloadStr, params.remainingBudgetMs);

    if (res.status < 200 || res.status >= 300) {
      if (res.status === 429) {
        recordFailure();
        finishUsage(true, 'rate_limited');
        throw new AiGatewayError('LLM_RATE_LIMITED', '外接模型服务限流 (429)', 'rate_limited', 429);
      }
      recordFailure();
      finishUsage(true, `http_${res.status}`);
      throw new AiGatewayError('LLM_HTTP_ERROR', `外接模型服务返回异常状态 ${res.status}`, `http_${res.status}`, res.status);
    }

    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(res.body) as Record<string, unknown>;
    } catch {
      recordFailure();
      finishUsage(true, 'invalid_json');
      throw new AiGatewayError('LLM_INVALID_JSON', '外接模型返回非法 JSON', 'invalid_json');
    }

    const usage = (parsed.usage ?? {}) as Record<string, unknown>;
    const promptTokens = typeof usage.prompt_tokens === 'number' ? usage.prompt_tokens : 0;
    const completionTokens = typeof usage.completion_tokens === 'number' ? usage.completion_tokens : 0;

    recordSuccess();
    finishUsage(false, undefined, promptTokens, completionTokens);

    return {
      json: parsed,
      promptTokens,
      completionTokens,
      latencyMs: Date.now() - start,
    };
  } catch (err) {
    if (!(err instanceof AiGatewayError)) {
      recordFailure();
      finishUsage(true, 'network_error');
      throw new AiGatewayError('LLM_NETWORK_ERROR', '外接模型网络请求失败', 'network_error');
    }
    throw err;
  } finally {
    inFlightCount = Math.max(0, inFlightCount - 1);
  }
}
