import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Bot,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  GitBranch,
  Loader2,
  RefreshCw,
  Repeat2,
  RotateCcw,
  Search,
  ShieldCheck,
  Zap,
} from 'lucide-react';
import type { IntegrationEvent, OutboxJob } from '@omnifactory/shared';
import { api, ApiError, type LineageTraceResult } from '../api/client';
import { usePlatform } from '../context/PlatformContext';
import { LineageGraph } from '../components/LineageGraph';

const EVENT_STATUS_META: Record<IntegrationEvent['status'], { label: string; cls: string }> = {
  PROCESSED: { label: 'PROCESSED 已过账', cls: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300' },
  RECONCILED: { label: 'RECONCILED 已对账核销', cls: 'bg-cyan-500/15 text-cyan-700 dark:text-cyan-300' },
  DELIVERED_ACK_LOST: { label: 'ACK丢失待对账', cls: 'bg-amber-500/15 text-amber-700 dark:text-amber-300' },
  DUPLICATE_BLOCKED: { label: 'DUPLICATE_BLOCKED 已防重', cls: 'bg-indigo-500/15 text-indigo-700 dark:text-indigo-300' },
  FAILED: { label: 'FAILED 投递失败', cls: 'bg-rose-500/15 text-rose-700 dark:text-rose-300' },
};

const OUTBOX_STATUS_CLS: Record<OutboxJob['status'], string> = {
  PENDING: 'bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-300',
  PROCESSING: 'bg-cyan-500/15 text-cyan-700 dark:text-cyan-300',
  DELIVERED: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
  RETRY_SCHEDULED: 'bg-amber-500/15 text-amber-700 dark:text-amber-300',
  DEAD_LETTER: 'bg-rose-500/15 text-rose-700 dark:text-rose-300',
  PAUSED: 'bg-indigo-500/15 text-indigo-700 dark:text-indigo-300',
};

const DEMO_QUERIES = ['RM-CTRL-202604A', 'WO-70', 'SN-7001', 'T-30', 'SO-2026-100'];

export function IntegrationPage() {
  const { user, appMode, hasPermission, openAiWithPrompt, dataVersion, bumpDataVersion } =
    usePlatform();
  const isDemo = appMode === 'demo';
  const canSimulate = isDemo && hasPermission('integration:simulate');
  const canEmit = hasPermission('integration:emit');
  const canReconcile = hasPermission('integration:reconcile');
  const isAdmin = user?.role === 'admin';

  const [activeTab, setActiveTab] = useState<'events' | 'trace'>('events');

  // Event Bus state (paginated)
  const [events, setEvents] = useState<IntegrationEvent[]>([]);
  const [eventsTotal, setEventsTotal] = useState(0);
  const [eventsOffset, setEventsOffset] = useState(0);
  const eventsLimit = 25;
  const [eventFilter, setEventFilter] = useState<IntegrationEvent['status'] | ''>('');
  const [eventsLoading, setEventsLoading] = useState(true);

  // Outbox Queue state
  const [outboxJobs, setOutboxJobs] = useState<OutboxJob[]>([]);
  const [outboxLoading, setOutboxLoading] = useState(false);
  const [replayingId, setReplayingId] = useState<string | null>(null);
  const [syncingInbound, setSyncingInbound] = useState(false);

  const [actionBanner, setActionBanner] = useState<{
    kind: 'info' | 'warn' | 'ok';
    text: string;
  } | null>(null);
  const [busyEventId, setBusyEventId] = useState<string | null>(null);
  const [simulating, setSimulating] = useState(false);

  // Lineage state (no hardcoded demo query in production mode!)
  const [traceQuery, setTraceQuery] = useState(isDemo ? 'RM-CTRL-202604A' : '');
  const [traceResult, setTraceResult] = useState<LineageTraceResult | null>(null);
  const [traceLoading, setTraceLoading] = useState(false);

  const formatErr = (err: unknown, fallback: string) => {
    if (err instanceof ApiError) {
      return `${err.message}${err.requestId ? ` (requestId: ${err.requestId})` : ''}`;
    }
    return err instanceof Error ? err.message : fallback;
  };

  const loadEvents = useCallback(async () => {
    setEventsLoading(true);
    try {
      const res = await api.getIntegrationEvents({
        status: eventFilter || undefined,
        limit: eventsLimit,
        offset: eventsOffset,
      });
      setEvents(res.events);
      setEventsTotal(res.pagination.total);
    } catch (err) {
      setActionBanner({ kind: 'warn', text: formatErr(err, '加载集成事件失败') });
    } finally {
      setEventsLoading(false);
    }
  }, [eventFilter, eventsOffset]);

  const loadOutbox = useCallback(async () => {
    setOutboxLoading(true);
    try {
      const res = await api.getOutbox({ limit: 20, offset: 0 });
      setOutboxJobs(res.jobs);
    } catch {
      // non-fatal if outbox endpoint restricted
    } finally {
      setOutboxLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadEvents();
    void loadOutbox();
  }, [loadEvents, loadOutbox, dataVersion]);

  const runTrace = useCallback(async (query: string) => {
    const q = query.trim();
    if (!q) return;
    setTraceQuery(q);
    setTraceLoading(true);
    try {
      const res = await api.traceLineage(q);
      setTraceResult(res);
    } catch (err) {
      setActionBanner({ kind: 'warn', text: formatErr(err, '批次追溯查询失败') });
    } finally {
      setTraceLoading(false);
    }
  }, []);

  useEffect(() => {
    if (activeTab === 'trace' && isDemo && !traceResult && traceQuery) {
      void runTrace(traceQuery);
    }
  }, [activeTab, isDemo, traceResult, traceQuery, runTrace]);

  const handleSimulateLostAck = async () => {
    if (!canSimulate) return;
    setSimulating(true);
    try {
      const res = await api.simulateLostAck({
        eventType: 'MATERIAL_ISSUE_POST',
        sourceSystem: 'WMS',
        targetSystem: 'ERP',
        payload: { qty: 1, note: '沙箱模拟回执丢失演练' },
      });
      setActionBanner({
        kind: 'warn',
        text: `已模拟扣库回执丢失：${res.event.eventId}（凭证 ${res.event.voucherNo ?? '已生成'}）。请尝试「重发测试幂等防重」或「一键对账核销」。`,
      });
      await Promise.all([loadEvents(), loadOutbox()]);
      bumpDataVersion();
    } catch (err) {
      setActionBanner({ kind: 'warn', text: formatErr(err, '模拟失败') });
    } finally {
      setSimulating(false);
    }
  };

  const handleReplayDuplicate = async (evt: IntegrationEvent) => {
    if (!canEmit) return;
    setBusyEventId(evt.eventId);
    try {
      const res = await api.emitEvent({
        eventId: evt.eventId,
        eventType: evt.eventType,
        sourceSystem: evt.sourceSystem,
        targetSystem: evt.targetSystem,
        mode: evt.mode,
        payload: evt.payload,
      });
      setActionBanner({
        kind: res.deduplicated ? 'ok' : 'info',
        text: res.deduplicated
          ? `幂等防重拦截成功！${evt.eventId} 已阻断重复扣账（${res.message}），原凭证 ${res.event.voucherNo ?? '无'} 仅过账一次。`
          : `事件 ${evt.eventId} 处理结果：${res.message}`,
      });
      await Promise.all([loadEvents(), loadOutbox()]);
      bumpDataVersion();
    } catch (err) {
      setActionBanner({ kind: 'warn', text: formatErr(err, '重发事件失败') });
    } finally {
      setBusyEventId(null);
    }
  };

  const handleReconcile = async (evt: IntegrationEvent) => {
    if (!canReconcile) return;
    setBusyEventId(evt.eventId);
    try {
      const res = await api.reconcileEvent(evt.eventId);
      setActionBanner({
        kind: 'ok',
        text: `对账核销完成：${evt.eventId} → ${res.action}`,
      });
      await Promise.all([loadEvents(), loadOutbox()]);
      bumpDataVersion();
    } catch (err) {
      setActionBanner({ kind: 'warn', text: formatErr(err, '对账核销失败') });
    } finally {
      setBusyEventId(null);
    }
  };

  const handleReplayOutbox = async (job: OutboxJob) => {
    if (!isAdmin) return;
    setReplayingId(job.id);
    try {
      const res = await api.replayOutboxJob(job.id);
      setActionBanner({
        kind: 'ok',
        text: res.message ?? `已重放 Outbox 任务 ${job.eventId}`,
      });
      await loadOutbox();
      bumpDataVersion();
    } catch (err) {
      setActionBanner({ kind: 'warn', text: formatErr(err, '重放 Outbox 失败') });
    } finally {
      setReplayingId(null);
    }
  };

  const handleInboundSync = async () => {
    setSyncingInbound(true);
    try {
      const res = await api.syncInbound({});
      setActionBanner({
        kind: 'ok',
        text: res.message ?? `入站同步完成（处理 ${res.synced ?? 0} 条）`,
      });
      await Promise.all([loadEvents(), loadOutbox()]);
      bumpDataVersion();
    } catch (err) {
      setActionBanner({ kind: 'warn', text: formatErr(err, '入站同步失败') });
    } finally {
      setSyncingInbound(false);
    }
  };

  return (
    <div className="space-y-5 of-fade-in">
      {/* Header & Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900 dark:text-slate-100">
            集成总线与正反向谱系追溯
          </h1>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            幂等事件台账与 Outbox 投递队列（图55–56）· 批次与序列号全链路穿透（图50）
          </p>
        </div>

        <div className="inline-flex rounded-xl border border-slate-200 bg-white p-1 dark:border-slate-800 dark:bg-slate-900">
          <button
            type="button"
            onClick={() => setActiveTab('events')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition ${
              activeTab === 'events'
                ? 'bg-cyan-600 text-white shadow-sm'
                : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
            }`}
          >
            <Activity className="h-3.5 w-3.5" />
            幂等事件总线与 Outbox
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('trace')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition ${
              activeTab === 'trace'
                ? 'bg-cyan-600 text-white shadow-sm'
                : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
            }`}
          >
            <GitBranch className="h-3.5 w-3.5" />
            正/反向批次追溯图谱
          </button>
        </div>
      </div>

      {/* Live Action Banner */}
      {actionBanner && (
        <div
          className={`flex items-start justify-between gap-3 rounded-xl border px-4 py-3 text-xs ${
            actionBanner.kind === 'ok'
              ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200'
              : actionBanner.kind === 'warn'
                ? 'border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-200'
                : 'border-cyan-500/40 bg-cyan-500/10 text-cyan-800 dark:text-cyan-200'
          }`}
        >
          <span className="leading-relaxed">{actionBanner.text}</span>
          <button
            type="button"
            onClick={() => setActionBanner(null)}
            className="shrink-0 opacity-70 hover:opacity-100"
          >
            关闭
          </button>
        </div>
      )}

      {activeTab === 'events' ? (
        <div className="space-y-4">
          {/* Controls */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
            <div className="flex flex-wrap items-center gap-2">
              {canSimulate && (
                <button
                  type="button"
                  disabled={simulating}
                  onClick={() => void handleSimulateLostAck()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-3.5 py-2 text-xs font-semibold text-white hover:bg-amber-600 disabled:opacity-60"
                >
                  {simulating ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Zap className="h-3.5 w-3.5" />
                  )}
                  模拟扣库回执丢失 (沙箱)
                </button>
              )}
              {canEmit && (
                <button
                  type="button"
                  disabled={syncingInbound}
                  onClick={() => void handleInboundSync()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-cyan-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-cyan-500 disabled:opacity-60"
                >
                  {syncingInbound ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <RefreshCw className="h-3.5 w-3.5" />
                  )}
                  触发入站同步
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  void loadEvents();
                  void loadOutbox();
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-700 hover:border-cyan-500 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                刷新
              </button>
            </div>

            <select
              value={eventFilter}
              onChange={(e) => {
                setEventFilter(e.target.value as IntegrationEvent['status'] | '');
                setEventsOffset(0);
              }}
              className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-800 outline-none focus:border-cyan-500 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            >
              <option value="">全部事件状态</option>
              <option value="PROCESSED">PROCESSED 已过账</option>
              <option value="DELIVERED_ACK_LOST">DELIVERED_ACK_LOST 回执丢失</option>
              <option value="DUPLICATE_BLOCKED">DUPLICATE_BLOCKED 已防重</option>
              <option value="FAILED">FAILED 失败</option>
              <option value="RECONCILED">RECONCILED 已对账核销</option>
            </select>
          </div>

          {/* Events Table (paginated) */}
          <div className="rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900 overflow-hidden">
            {eventsLoading ? (
              <div className="flex items-center justify-center py-14 text-slate-500">
                <Loader2 className="h-6 w-6 animate-spin text-cyan-500" />
              </div>
            ) : events.length === 0 ? (
              <div className="py-12 text-center text-xs text-slate-400">当前无集成事件记录</div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 text-slate-500 dark:bg-slate-950/60 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                    <tr>
                      <th className="px-4 py-2.5 font-medium">幂等 eventId</th>
                      <th className="px-4 py-2.5 font-medium">事件类型</th>
                      <th className="px-4 py-2.5 font-medium">流向</th>
                      <th className="px-4 py-2.5 font-medium">状态</th>
                      <th className="px-4 py-2.5 font-medium text-center">重试次数</th>
                      <th className="px-4 py-2.5 font-medium">记账凭证号</th>
                      <th className="px-4 py-2.5 font-medium text-right">操作</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                    {events.map((evt) => {
                      const st = EVENT_STATUS_META[evt.status] ?? {
                        label: evt.status,
                        cls: 'bg-slate-200 text-slate-700',
                      };
                      const isBusy = busyEventId === evt.eventId;
                      return (
                        <tr key={evt.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                          <td className="px-4 py-3 font-mono font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                            {evt.eventId}
                            {evt.ackMessage && (
                              <div className="text-[10px] font-sans font-normal text-slate-400 max-w-[230px] truncate">
                                {evt.ackMessage}
                              </div>
                            )}
                          </td>
                          <td className="px-4 py-3 font-mono text-[11px] text-slate-600 dark:text-slate-300">
                            {evt.eventType}
                          </td>
                          <td className="px-4 py-3 whitespace-nowrap">
                            <span className="font-mono text-[11px] font-semibold text-slate-800 dark:text-slate-200">
                              {evt.sourceSystem} → {evt.targetSystem}
                            </span>
                            <div className="text-[10px] text-slate-400 font-mono">{evt.mode}</div>
                          </td>
                          <td className="px-4 py-3 whitespace-nowrap">
                            <span className={`rounded-md px-2 py-0.5 font-mono text-[10px] font-semibold ${st.cls}`}>
                              {st.label}
                            </span>
                          </td>
                          <td className="px-4 py-3 text-center font-mono tabular-nums text-slate-700 dark:text-slate-300">
                            {evt.attemptCount}
                          </td>
                          <td className="px-4 py-3 font-mono text-[11px] text-cyan-600 dark:text-cyan-400 whitespace-nowrap">
                            {evt.voucherNo ?? '—'}
                          </td>
                          <td className="px-4 py-3 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1.5">
                              {canEmit && (
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => void handleReplayDuplicate(evt)}
                                  className="inline-flex items-center gap-1 rounded-md border border-indigo-500/30 bg-indigo-500/10 px-2 py-1 text-[11px] font-semibold text-indigo-700 hover:bg-indigo-500/20 disabled:opacity-50 dark:text-indigo-300"
                                >
                                  <Repeat2 className="h-3 w-3" />
                                  重发防重
                                </button>
                              )}
                              {canReconcile &&
                                (evt.status === 'DELIVERED_ACK_LOST' || evt.status === 'FAILED') && (
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => void handleReconcile(evt)}
                                    className="inline-flex items-center gap-1 rounded-md bg-emerald-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
                                  >
                                    <CheckCircle2 className="h-3 w-3" />
                                    对账核销
                                  </button>
                                )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
            <div className="flex items-center justify-between border-t border-slate-200 px-4 py-2.5 text-xs dark:border-slate-800">
              <span className="text-slate-500">共 {eventsTotal} 条事件</span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={eventsOffset === 0}
                  onClick={() => setEventsOffset((o) => Math.max(0, o - eventsLimit))}
                  className="inline-flex items-center gap-1 rounded border border-slate-200 px-2.5 py-1 disabled:opacity-40 dark:border-slate-700"
                >
                  <ChevronLeft className="h-3.5 w-3.5" />
                  上一页
                </button>
                <button
                  type="button"
                  disabled={eventsOffset + eventsLimit >= eventsTotal}
                  onClick={() => setEventsOffset((o) => o + eventsLimit)}
                  className="inline-flex items-center gap-1 rounded border border-slate-200 px-2.5 py-1 disabled:opacity-40 dark:border-slate-700"
                >
                  下一页
                  <ChevronRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          </div>

          {/* Outbox Delivery Queue Sub-section */}
          <div className="rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900 overflow-hidden">
            <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3 dark:border-slate-800">
              <div className="flex items-center gap-2 text-xs font-bold text-slate-900 dark:text-slate-100">
                <Activity className="h-4 w-4 text-cyan-500" />
                Outbox 事务外发队列 ({outboxJobs.length})
              </div>
              {outboxLoading && <Loader2 className="h-3.5 w-3.5 animate-spin text-cyan-500" />}
            </div>
            {outboxJobs.length === 0 ? (
              <div className="py-8 text-center text-xs text-slate-400">当前无 Outbox 外发任务</div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 text-slate-500 dark:bg-slate-950/60 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                    <tr>
                      <th className="px-4 py-2 font-medium">eventId</th>
                      <th className="px-4 py-2 font-medium">适配器</th>
                      <th className="px-4 py-2 font-medium">投递状态</th>
                      <th className="px-4 py-2 font-medium text-center">尝试</th>
                      <th className="px-4 py-2 font-medium">远端凭证号</th>
                      <th className="px-4 py-2 font-medium">最近错误</th>
                      <th className="px-4 py-2 font-medium text-right">操作</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                    {outboxJobs.map((job) => (
                      <tr key={job.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                        <td className="px-4 py-2.5 font-mono font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                          {job.eventId}
                        </td>
                        <td className="px-4 py-2.5 font-mono text-[11px] text-slate-600 dark:text-slate-300">
                          {job.adapterName}
                        </td>
                        <td className="px-4 py-2.5 whitespace-nowrap">
                          <span className={`rounded px-2 py-0.5 font-mono text-[10px] font-semibold ${OUTBOX_STATUS_CLS[job.status]}`}>
                            {job.status}
                          </span>
                        </td>
                        <td className="px-4 py-2.5 text-center font-mono">
                          {job.attemptCount}/{job.maxAttempts}
                        </td>
                        <td className="px-4 py-2.5 font-mono text-[11px] text-emerald-600 dark:text-emerald-400">
                          {job.remoteVoucherNo ?? '—'}
                        </td>
                        <td className="px-4 py-2.5 max-w-xs truncate text-[10px] text-rose-600 dark:text-rose-400">
                          {job.lastError ?? '—'}
                        </td>
                        <td className="px-4 py-2.5 text-right whitespace-nowrap">
                          {isAdmin &&
                            (job.status === 'DEAD_LETTER' ||
                              job.status === 'RETRY_SCHEDULED' ||
                              job.status === 'PAUSED') && (
                              <button
                                type="button"
                                disabled={replayingId === job.id}
                                onClick={() => void handleReplayOutbox(job)}
                                className="inline-flex items-center gap-1 rounded bg-cyan-600 px-2 py-1 text-[10px] font-semibold text-white hover:bg-cyan-500 disabled:opacity-50"
                              >
                                <RotateCcw className="h-3 w-3" />
                                重放死信
                              </button>
                            )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Diagram 56 Recovery Decision Reference Card */}
          <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
            <div className="mb-3 flex items-center gap-2 text-xs font-bold text-slate-900 dark:text-slate-100">
              <ShieldCheck className="h-4 w-4 text-cyan-500" />
              图56 · 跨系统异常恢复与防重复过账决策矩阵
            </div>
            <div className="grid grid-cols-1 gap-3 md:grid-cols-3 text-xs">
              <div className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-3">
                <div className="flex items-center gap-1.5 font-semibold text-amber-700 dark:text-amber-300">
                  <AlertTriangle className="h-3.5 w-3.5" />
                  DELIVERED_ACK_LOST
                </div>
                <p className="mt-1.5 text-slate-600 dark:text-slate-300 leading-relaxed">
                  目标端可能已扣库/生凭证，但回执超时。<strong>严禁新建单据重发</strong>，必须凭原{' '}
                  <span className="font-mono">eventId</span> 执行对账查询核销为 RECONCILED。
                </p>
              </div>
              <div className="rounded-lg border border-indigo-500/30 bg-indigo-500/5 p-3">
                <div className="flex items-center gap-1.5 font-semibold text-indigo-700 dark:text-indigo-300">
                  <Repeat2 className="h-3.5 w-3.5" />
                  重复消息重投 (Replay)
                </div>
                <p className="mt-1.5 text-slate-600 dark:text-slate-300 leading-relaxed">
                  接收端校验全局唯一索引 <span className="font-mono">eventId</span>，命中已处理状态直接返回{' '}
                  <span className="font-mono">DUPLICATE_BLOCKED</span>，保障库存只扣一次。
                </p>
              </div>
              <div className="rounded-lg border border-rose-500/30 bg-rose-500/5 p-3">
                <div className="flex items-center gap-1.5 font-semibold text-rose-700 dark:text-rose-300">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  DEAD_LETTER / FAILED
                </div>
                <p className="mt-1.5 text-slate-600 dark:text-slate-300 leading-relaxed">
                  远端不可达或达到最大重试上限后进入死信队列；修复目标端或网络后由管理员一键重放闭环。
                </p>
              </div>
            </div>
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          {/* Trace Search & Conditional Demo Chips */}
          <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900 space-y-3">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void runTrace(traceQuery);
              }}
              className="flex flex-wrap items-center gap-2.5"
            >
              <div className="relative flex-1 min-w-[240px]">
                <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  value={traceQuery}
                  onChange={(e) => setTraceQuery(e.target.value)}
                  placeholder="输入原料批次、工单号、序列号、运单号或销售订单号..."
                  className="w-full rounded-lg border border-slate-200 bg-slate-50 py-2 pl-9 pr-3 font-mono text-xs text-slate-900 outline-none focus:border-cyan-500 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                />
              </div>
              <button
                type="submit"
                disabled={traceLoading || !traceQuery.trim()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-cyan-600 px-4 py-2 text-xs font-semibold text-white hover:bg-cyan-500 disabled:opacity-60"
              >
                {traceLoading ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <GitBranch className="h-3.5 w-3.5" />
                )}
                穿透追溯
              </button>
              <button
                type="button"
                disabled={!traceQuery.trim()}
                onClick={() =>
                  openAiWithPrompt(
                    `针对批次/单号 ${traceQuery} 进行正反向谱系分析，评估波及的工单、序列号、发运单，并生成质量隔离与处置提案。`,
                  )
                }
                className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-500/40 bg-cyan-500/10 px-3.5 py-2 text-xs font-semibold text-cyan-700 hover:bg-cyan-500/20 disabled:opacity-50 dark:text-cyan-300"
              >
                <Bot className="h-3.5 w-3.5" />
                让 AI 生成召回/处置方案
              </button>
            </form>

            {isDemo && (
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="text-slate-500 dark:text-slate-400">沙箱演示节点:</span>
                {DEMO_QUERIES.map((q) => (
                  <button
                    key={q}
                    type="button"
                    onClick={() => void runTrace(q)}
                    className={`rounded-md border px-2 py-0.5 font-mono text-[11px] font-medium transition ${
                      traceQuery === q
                        ? 'border-cyan-500 bg-cyan-500/15 text-cyan-700 dark:text-cyan-300'
                        : 'border-slate-200 bg-slate-50 text-slate-600 hover:border-cyan-400 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
                    }`}
                  >
                    {q}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Impact Summary */}
          {traceResult && (
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <div className="rounded-xl border border-slate-200 bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900">
                <div className="text-[11px] text-slate-500 dark:text-slate-400">匹配核心节点</div>
                <div className="mt-1 font-mono text-xl font-bold text-cyan-600 dark:text-cyan-400">
                  {traceResult.matchedNodes.length}
                </div>
              </div>
              <div className="rounded-xl border border-slate-200 bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900">
                <div className="text-[11px] text-slate-500 dark:text-slate-400">上游追溯边</div>
                <div className="mt-1 font-mono text-xl font-bold text-amber-600 dark:text-amber-400">
                  {traceResult.backwardEdges.length}
                </div>
              </div>
              <div className="rounded-xl border border-slate-200 bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900">
                <div className="text-[11px] text-slate-500 dark:text-slate-400">下游波及边</div>
                <div className="mt-1 font-mono text-xl font-bold text-emerald-600 dark:text-emerald-400">
                  {traceResult.forwardEdges.length}
                </div>
              </div>
              <div className="rounded-xl border border-slate-200 bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900">
                <div className="text-[11px] text-slate-500 dark:text-slate-400">涉及业务系统</div>
                <div className="mt-1.5 flex flex-wrap gap-1">
                  {(traceResult.impactSummary?.affectedSystems ?? []).length > 0 ? (
                    traceResult.impactSummary.affectedSystems!.map((code) => (
                      <span
                        key={code}
                        className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-slate-700 dark:bg-slate-800 dark:text-slate-300"
                      >
                        {code}
                      </span>
                    ))
                  ) : (
                    <span className="font-mono text-xs text-slate-400">—</span>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* Lineage Graph */}
          {traceLoading ? (
            <div className="flex items-center justify-center rounded-xl border border-slate-200 bg-white py-16 dark:border-slate-800 dark:bg-slate-900">
              <Loader2 className="h-6 w-6 animate-spin text-cyan-500" />
            </div>
          ) : traceResult ? (
            <LineageGraph
              matchedNodes={traceResult.matchedNodes}
              backwardEdges={traceResult.backwardEdges}
              forwardEdges={traceResult.forwardEdges}
              onSelectNode={(nodeId) => void runTrace(nodeId)}
            />
          ) : (
            <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50/70 py-14 text-center text-xs text-slate-400 dark:border-slate-700 dark:bg-slate-900/50">
              请输入批次号、工单号或序列号开始正反向谱系穿透
            </div>
          )}
        </div>
      )}
    </div>
  );
}
