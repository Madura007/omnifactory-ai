import type { IntegrationEvent } from '@omnifactory/shared';
import type { AppConfig } from '../config/env.js';

export interface ErpPostResult {
  ok: boolean;
  remoteVoucherNo?: string;
  statusCode?: number;
  error?: string;
}

export interface ErpVoucherLookupResult {
  found: boolean;
  remoteVoucherNo?: string;
  checkedRemote: boolean;
  error?: string;
}

export interface ErpInboundSyncResult {
  ok: boolean;
  records: Array<Record<string, unknown>>;
  error?: string;
}

export interface ErpAdapter {
  readonly name: string;
  readonly configured: boolean;
  readonly outboundUrl?: string;
  readonly inboundUrl?: string;
  postEvent(event: IntegrationEvent): Promise<ErpPostResult>;
  lookupVoucher(eventId: string): Promise<ErpVoucherLookupResult>;
  fetchInboundRecords(systemCode?: string): Promise<ErpInboundSyncResult>;
}

export function createHttpErpAdapter(config: Pick<AppConfig, 'erpInboundUrl' | 'erpOutboundUrl' | 'erpApiKey'>): ErpAdapter {
  const outboundUrl = config.erpOutboundUrl;
  const inboundUrl = config.erpInboundUrl;
  const apiKey = config.erpApiKey;
  const configured = Boolean(outboundUrl || inboundUrl);

  const authHeaders = (): Record<string, string> => {
    const h: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    };
    if (apiKey) {
      h.Authorization = `Bearer ${apiKey}`;
      h['X-API-Key'] = apiKey;
    }
    return h;
  };

  return {
    name: 'http_erp',
    configured,
    outboundUrl,
    inboundUrl,

    async postEvent(event: IntegrationEvent): Promise<ErpPostResult> {
      if (!outboundUrl) {
        return {
          ok: false,
          error: 'ERP_OUTBOUND_URL is not configured.',
        };
      }
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 10_000);
      try {
        const res = await fetch(outboundUrl, {
          method: 'POST',
          headers: {
            ...authHeaders(),
            'Idempotency-Key': event.eventId,
          },
          body: JSON.stringify({
            eventId: event.eventId,
            eventType: event.eventType,
            sourceSystem: event.sourceSystem,
            targetSystem: event.targetSystem,
            payload: event.payload,
          }),
          signal: controller.signal,
          redirect: 'error',
        });

        if (!res.ok) {
          return {
            ok: false,
            statusCode: res.status,
            error: `Remote ERP returned HTTP ${res.status}`,
          };
        }
        const body = (await res.json().catch(() => ({}))) as { voucherNo?: string; remoteVoucherNo?: string };
        return {
          ok: true,
          statusCode: res.status,
          remoteVoucherNo: body.remoteVoucherNo ?? body.voucherNo,
        };
      } catch (err) {
        return {
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        };
      } finally {
        clearTimeout(timer);
      }
    },

    async lookupVoucher(eventId: string): Promise<ErpVoucherLookupResult> {
      if (!outboundUrl) {
        return { found: false, checkedRemote: false };
      }
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 8_000);
      try {
        const url = new URL(outboundUrl);
        url.searchParams.set('eventId', eventId);
        const res = await fetch(url.toString(), {
          method: 'GET',
          headers: authHeaders(),
          signal: controller.signal,
          redirect: 'error',
        });
        if (res.status === 404) {
          return { found: false, checkedRemote: true };
        }
        if (!res.ok) {
          return { found: false, checkedRemote: true, error: `HTTP ${res.status}` };
        }
        const body = (await res.json().catch(() => ({}))) as {
          found?: boolean;
          voucherNo?: string;
          remoteVoucherNo?: string;
        };
        const voucher = body.remoteVoucherNo ?? body.voucherNo;
        return {
          found: body.found ?? Boolean(voucher),
          remoteVoucherNo: voucher,
          checkedRemote: true,
        };
      } catch (err) {
        return {
          found: false,
          checkedRemote: false,
          error: err instanceof Error ? err.message : String(err),
        };
      } finally {
        clearTimeout(timer);
      }
    },

    async fetchInboundRecords(systemCode?: string): Promise<ErpInboundSyncResult> {
      if (!inboundUrl) {
        return { ok: false, records: [], error: 'ERP_INBOUND_URL is not configured.' };
      }
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 10_000);
      try {
        const url = new URL(inboundUrl);
        if (systemCode) url.searchParams.set('systemCode', systemCode);
        const res = await fetch(url.toString(), {
          method: 'GET',
          headers: authHeaders(),
          signal: controller.signal,
          redirect: 'error',
        });
        if (!res.ok) {
          return { ok: false, records: [], error: `Inbound ERP returned HTTP ${res.status}` };
        }
        const body = (await res.json().catch(() => ({}))) as
          | Array<Record<string, unknown>>
          | { records?: Array<Record<string, unknown>> };
        const records = Array.isArray(body) ? body : (body.records ?? []);
        return { ok: true, records };
      } catch (err) {
        return {
          ok: false,
          records: [],
          error: err instanceof Error ? err.message : String(err),
        };
      } finally {
        clearTimeout(timer);
      }
    },
  };
}
