import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Cpu,
  ExternalLink,
  Loader2,
  MessageSquare,
  Send,
  Settings2,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
  Wrench,
  XCircle,
} from 'lucide-react';
import {
  canApproveRisk,
  type ActionProposal,
  type ActionProposalStatus,
  type AiMessage,
} from '@omnifactory/shared';
import { api, ApiError, type AiCapabilities } from '../api/client';
import { usePlatform } from '../context/PlatformContext';

const PROD_PROMPTS = [
  {
    title: '交付缺口与排程风险诊断',
    prompt: '综合当前销售订单、库存、采购承诺与在制工单，分析近期交付缺口与瓶颈资源并给出可执行提案。',
  },
  {
    title: '工程变更影响评估',
    prompt: '检查当前处于评审或生效阶段的工程变更记录，评估受影响的在制工单与库存批次。',
  },
  {
    title: '质量隔离与批次追溯',
    prompt: '汇总当前待检冻结与异常批次，分析关联工单与发运影响，提出隔离或复检提案。',
  },
  {
    title: '集成回执与异常对账',
    prompt: '检查跨系统事件总线中的异常、回执丢失或死信任务，给出幂等对账与核销建议。',
  },
];

const DEMO_PROMPTS = [
  {
    title: '100台设备月底交付风险',
    prompt: '综合当前订单、BOM版本、库存、供应商延期和CNC-04产能，分析100台伺服设备月底能否全部交付并给出方案。',
  },
  {
    title: 'ECN B版变更影响评估',
    prompt: '评估工程变更 ECN-2026-019 从A版升级到B版对 WO-70、WMS 库位与发运单 T-30 的影响范围。',
  },
  {
    title: 'RM-CTRL-202604A 批次追溯',
    prompt: '追溯原料批次 RM-CTRL-202604A 的正反向谱系，定位受影响序列号并提出隔离放行建议。',
  },
  {
    title: '丢失回执对账核销',
    prompt: '检查当前跨系统事件总线中是否存在 DELIVERED_ACK_LOST 或 FAILED 事件，给出幂等对账核销动作。',
  },
];

const PROPOSAL_STATUS_META: Record<ActionProposalStatus, { label: string; cls: string }> = {
  PENDING_APPROVAL: { label: '待审批', cls: 'bg-amber-500/15 text-amber-700 dark:text-amber-300' },
  APPROVED: { label: '已批准待执行', cls: 'bg-cyan-500/15 text-cyan-700 dark:text-cyan-300' },
  EXECUTING: { label: '执行中', cls: 'bg-indigo-500/15 text-indigo-700 dark:text-indigo-300' },
  EXECUTED: { label: '已执行', cls: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300' },
  REJECTED: { label: '已驳回', cls: 'bg-rose-500/15 text-rose-700 dark:text-rose-300' },
  FAILED: { label: '执行失败', cls: 'bg-rose-500/15 text-rose-700 dark:text-rose-300' },
  EXPIRED: { label: '已过期', cls: 'bg-slate-200 text-slate-600 dark:bg-slate-800 dark:text-slate-400' },
};

export function AiCommandCenterPage() {
  const { user, appMode, featureFlags, hasPermission, activeSystems, dataVersion, bumpDataVersion } =
    usePlatform();
  const canChat = hasPermission('ai:chat');
  const canConfigureAi = hasPermission('ai:settings');
  const byokFlagOn = Boolean(featureFlags.FEATURE_BYOK_ENABLED);

  const [centerTab, setCenterTab] = useState<'chat' | 'proposals'>('chat');
  const [capabilities, setCapabilities] = useState<AiCapabilities | null>(null);
  const [messages, setMessages] = useState<AiMessage[]>([]);
  const [proposals, setProposals] = useState<ActionProposal[]>([]);
  const [proposalFilter, setProposalFilter] = useState<'' | ActionProposalStatus>('');
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [expandedSteps, setExpandedSteps] = useState<Record<string, boolean>>({});
  const [busyProposalId, setBusyProposalId] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);

  // BYOK LLM settings (NEVER stores or displays masked key strings!)
  const [settings, setSettings] = useState<{
    provider: 'builtin' | 'openai_compatible';
    baseUrl: string;
    apiKey: string;
    model: string;
    hasApiKey: boolean;
  }>({
    provider: 'builtin',
    baseUrl: 'https://api.openai.com/v1',
    apiKey: '',
    model: 'gpt-4o-mini',
    hasApiKey: false,
  });
  const [savingSettings, setSavingSettings] = useState(false);
  const [settingsNotice, setSettingsNotice] = useState<string | null>(null);

  const endRef = useRef<HTMLDivElement>(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [caps, hist, st, propsList] = await Promise.all([
        api.getAiCapabilities(),
        api.getAiHistory('global'),
        api.getAiSettings(),
        api.getAiProposals(proposalFilter || undefined),
      ]);
      setCapabilities(caps);
      setMessages(hist);
      setProposals(propsList);
      setSettings((prev) => ({
        provider: st.provider ?? 'builtin',
        baseUrl: st.baseUrl || prev.baseUrl || 'https://api.openai.com/v1',
        apiKey: '', // ALWAYS blank!
        model: st.model || prev.model || 'gpt-4o-mini',
        hasApiKey: Boolean(st.hasApiKey),
      }));
    } catch {
      // resilient UI
    } finally {
      setLoading(false);
    }
  }, [proposalFilter]);

  useEffect(() => {
    void loadAll();
  }, [loadAll, dataVersion]);

  useEffect(() => {
    if (centerTab === 'chat') {
      endRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages.length, busy, centerTab]);

  const handleSend = async (promptText: string) => {
    const trimmed = promptText.trim();
    if (!trimmed || busy || !canChat) return;
    setBusy(true);
    setInput('');
    const localUser: AiMessage = {
      id: `local-${Date.now()}`,
      sessionId: 'global',
      role: 'user',
      content: trimmed,
      mode:
        settings.provider === 'openai_compatible' ? 'llm_openai_compatible' : 'builtin_live_data',
      activeSystems,
      createdAt: new Date().toISOString(),
    };
    setMessages((prev) => [...prev, localUser]);

    try {
      const reply = await api.aiChat({ message: trimmed, sessionId: 'global' });
      setMessages((prev) => [...prev, reply]);
      if (reply.proposals && reply.proposals.length > 0) {
        const latest = await api.getAiProposals(proposalFilter || undefined);
        setProposals(latest);
      }
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        {
          id: `err-${Date.now()}`,
          sessionId: 'global',
          role: 'assistant',
          content: `AI 调度失败：${err instanceof Error ? err.message : '未知错误'}`,
          mode: 'builtin_live_data',
          activeSystems,
          createdAt: new Date().toISOString(),
        },
      ]);
    } finally {
      setBusy(false);
    }
  };

  const handleClear = async () => {
    await api.clearAiHistory('global');
    setMessages([]);
  };

  const handleProposalErr = (err: unknown, fallback: string) => {
    if (err instanceof ApiError) {
      setActionNotice(`${err.message}${err.requestId ? ` (requestId: ${err.requestId})` : ''}`);
    } else {
      setActionNotice(err instanceof Error ? err.message : fallback);
    }
  };

  const handleApprove = async (p: ActionProposal) => {
    setBusyProposalId(p.id);
    setActionNotice(null);
    try {
      const updated = await api.approveProposal(p.id);
      setProposals((prev) => prev.map((x) => (x.id === updated.id ? updated : x)));
      setActionNotice(`提案 ${p.title} 已批准。`);
    } catch (err) {
      handleProposalErr(err, '批准失败');
    } finally {
      setBusyProposalId(null);
    }
  };

  const handleReject = async (p: ActionProposal) => {
    const reason = window.prompt('请输入驳回原因（可选）：', '') ?? '';
    setBusyProposalId(p.id);
    setActionNotice(null);
    try {
      const updated = await api.rejectProposal(p.id, reason);
      setProposals((prev) => prev.map((x) => (x.id === updated.id ? updated : x)));
      setActionNotice(`提案 ${p.title} 已驳回。`);
    } catch (err) {
      handleProposalErr(err, '驳回失败');
    } finally {
      setBusyProposalId(null);
    }
  };

  const handleExecute = async (p: ActionProposal) => {
    setBusyProposalId(p.id);
    setActionNotice(null);
    try {
      const res = await api.executeProposal(p.id);
      if (res.proposal) {
        setProposals((prev) => prev.map((x) => (x.id === res.proposal!.id ? res.proposal! : x)));
      } else {
        const latest = await api.getAiProposals(proposalFilter || undefined);
        setProposals(latest);
      }
      setActionNotice(`提案已执行：${res.result}`);
      bumpDataVersion();
    } catch (err) {
      handleProposalErr(err, '执行失败');
    } finally {
      setBusyProposalId(null);
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canConfigureAi) return;
    setSavingSettings(true);
    setSettingsNotice(null);
    try {
      const updated = await api.updateAiSettings({
        provider: settings.provider,
        baseUrl: settings.baseUrl,
        apiKey: settings.apiKey.trim() || undefined,
        model: settings.model,
      });
      setSettings((prev) => ({
        provider: updated.provider,
        baseUrl: updated.baseUrl ?? prev.baseUrl,
        model: updated.model ?? prev.model,
        hasApiKey: Boolean(updated.hasApiKey),
        apiKey: '', // ALWAYS cleared after save
      }));
      setSettingsNotice('模型配置已保存，立即生效。');
    } catch (err) {
      setSettingsNotice(
        `保存失败：${err instanceof ApiError ? `${err.message} (${err.code})` : err instanceof Error ? err.message : '未知错误'}`,
      );
    } finally {
      setSavingSettings(false);
    }
  };

  const renderProposalCard = (p: ActionProposal) => {
    const stMeta = PROPOSAL_STATUS_META[p.status] ?? {
      label: p.status,
      cls: 'bg-slate-200 text-slate-700',
    };
    const isHigh = p.riskLevel === 'high';
    const isSelf = Boolean(user && p.proposerId === user.id);
    const canApprove = user ? canApproveRisk(user.role, p.riskLevel) : false;
    const dualBlocked = isHigh && isSelf;
    const isBusy = busyProposalId === p.id;

    return (
      <div
        key={p.id}
        className="rounded-xl border border-cyan-500/35 bg-white p-3 text-xs dark:bg-slate-900 space-y-2"
      >
        <div className="flex items-start justify-between gap-2">
          <div>
            <div className="font-bold text-slate-900 dark:text-slate-100">{p.title}</div>
            <div className="mt-0.5 font-mono text-[10px] text-slate-400">
              {p.targetSystem} · {p.actionType} · 发起人: {p.proposerName}
            </div>
          </div>
          <span className={`shrink-0 rounded px-2 py-0.5 text-[10px] font-semibold ${stMeta.cls}`}>
            {stMeta.label}
          </span>
        </div>
        <p className="text-[11px] text-slate-600 dark:text-slate-300">{p.description}</p>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <span
              className={`inline-flex items-center gap-1 text-[10px] font-semibold ${
                isHigh
                  ? 'text-rose-500'
                  : p.riskLevel === 'medium'
                    ? 'text-amber-500'
                    : 'text-emerald-500'
              }`}
            >
              <ShieldAlert className="h-3 w-3" />
              风险: {p.riskLevel}
            </span>
            {isHigh && (
              <span className="rounded bg-rose-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-rose-600 dark:text-rose-300">
                需双人复核（不可自批）
              </span>
            )}
          </div>
          <div className="flex items-center gap-1.5">
            {p.status === 'PENDING_APPROVAL' && (
              <>
                <button
                  type="button"
                  disabled={isBusy || !canApprove || dualBlocked}
                  title={dualBlocked ? '高风险提案不可自批' : !canApprove ? '无审批权限' : undefined}
                  onClick={() => void handleApprove(p)}
                  className="rounded bg-emerald-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-500 disabled:opacity-40"
                >
                  批准
                </button>
                <button
                  type="button"
                  disabled={isBusy || !canApprove}
                  onClick={() => void handleReject(p)}
                  className="rounded border border-rose-500/30 px-2.5 py-1 text-[11px] font-semibold text-rose-600 hover:bg-rose-500/10 disabled:opacity-40 dark:text-rose-300"
                >
                  驳回
                </button>
              </>
            )}
            {p.status === 'APPROVED' && (
              <button
                type="button"
                disabled={isBusy}
                onClick={() => void handleExecute(p)}
                className="inline-flex items-center gap-1 rounded bg-cyan-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-cyan-500 disabled:opacity-50"
              >
                {isBusy && <Loader2 className="h-3 w-3 animate-spin" />}
                执行提案
              </button>
            )}
          </div>
        </div>
        {p.status === 'EXECUTED' && p.executionResult && (
          <div className="rounded bg-emerald-500/10 px-2 py-1 text-[10px] text-emerald-700 dark:text-emerald-300">
            <CheckCircle2 className="mr-1 inline h-3 w-3" />
            {p.executionResult}
          </div>
        )}
        {p.status === 'REJECTED' && p.rejectionReason && (
          <div className="rounded bg-rose-500/10 px-2 py-1 text-[10px] text-rose-700 dark:text-rose-300">
            驳回原因：{p.rejectionReason}
          </div>
        )}
      </div>
    );
  };

  const enabledTools = capabilities?.enabledTools ?? [];
  const disabledTools = capabilities?.disabledTools ?? [];
  const prompts = appMode === 'demo' ? DEMO_PROMPTS : PROD_PROMPTS;
  const pendingCount = proposals.filter((p) => p.status === 'PENDING_APPROVAL').length;
  const byokEditable = canConfigureAi && (byokFlagOn || capabilities?.byokEnabled === true);

  return (
    <div className="space-y-4 of-fade-in">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900 dark:text-slate-100">
            AI 跨系统指挥中心
          </h1>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            动态工具矩阵实时跟随已选系统（当前 {activeSystems.length}/16）· 服务端提案审批闭环
          </p>
        </div>
        <div className="flex items-center gap-2">
          {capabilities?.circuitOpen && (
            <span className="inline-flex items-center gap-1 rounded-full bg-rose-500/15 px-2.5 py-1 text-[11px] font-semibold text-rose-600 dark:text-rose-300">
              <AlertTriangle className="h-3.5 w-3.5" />
              LLM 熔断降级中
            </span>
          )}
          <Link
            to="/composer"
            className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-500/40 bg-cyan-500/10 px-3 py-1.5 text-xs font-semibold text-cyan-700 hover:bg-cyan-500/20 dark:text-cyan-300"
          >
            调整系统组合
            <ExternalLink className="h-3.5 w-3.5" />
          </Link>
        </div>
      </div>

      {actionNotice && (
        <div className="flex items-center justify-between rounded-xl border border-cyan-500/40 bg-cyan-500/10 px-4 py-2.5 text-xs text-cyan-800 dark:text-cyan-200">
          <span>{actionNotice}</span>
          <button type="button" onClick={() => setActionNotice(null)} className="opacity-70 hover:opacity-100">
            关闭
          </button>
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[280px_1fr_290px]">
        {/* Left: Dynamic Tool Registry */}
        <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900 flex flex-col max-h-[720px]">
          <div className="flex items-center justify-between border-b border-slate-200 pb-3 dark:border-slate-800">
            <div className="flex items-center gap-2 text-xs font-bold text-slate-900 dark:text-slate-100">
              <Wrench className="h-4 w-4 text-cyan-500" />
              动态 AI 工具矩阵
            </div>
            <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 font-mono text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
              {enabledTools.length} 在线
            </span>
          </div>

          <div className="mt-3 flex-1 overflow-y-auto space-y-4 pr-1">
            {loading ? (
              <div className="py-8 text-center text-xs text-slate-400">加载工具注册表…</div>
            ) : (
              <>
                <div>
                  <div className="mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-emerald-600 dark:text-emerald-400">
                    已激活工具 ({enabledTools.length})
                  </div>
                  <div className="space-y-1.5">
                    {enabledTools.map((tool) => (
                      <div
                        key={tool.name}
                        className="rounded-lg border border-emerald-500/25 bg-emerald-500/5 p-2 text-[11px]"
                      >
                        <div className="flex items-center justify-between gap-1">
                          <span className="font-mono font-semibold text-slate-900 dark:text-slate-100 truncate">
                            {tool.name}
                          </span>
                          <span className="shrink-0 rounded bg-emerald-500/20 px-1.5 py-0.5 font-mono text-[9px] font-bold text-emerald-700 dark:text-emerald-300">
                            {tool.system}
                          </span>
                        </div>
                        <p className="mt-0.5 text-[10px] text-slate-500 dark:text-slate-400 line-clamp-2">
                          {tool.description}
                        </p>
                      </div>
                    ))}
                  </div>
                </div>

                {disabledTools.length > 0 && (
                  <div>
                    <div className="mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                      未启用 / 已屏蔽 ({disabledTools.length})
                    </div>
                    <div className="space-y-1.5">
                      {disabledTools.map((tool) => (
                        <div
                          key={tool.name}
                          className="rounded-lg border border-dashed border-slate-300 bg-slate-50/70 p-2 text-[11px] opacity-75 dark:border-slate-700 dark:bg-slate-950/50"
                        >
                          <div className="flex items-center justify-between gap-1">
                            <span className="font-mono text-slate-500 line-through truncate">
                              {tool.name}
                            </span>
                            <span className="inline-flex items-center gap-0.5 rounded bg-slate-200 px-1.5 py-0.5 font-mono text-[9px] text-slate-500 dark:bg-slate-800">
                              <XCircle className="h-2.5 w-2.5" />
                              {tool.system}
                            </span>
                          </div>
                          {tool.reason && (
                            <p className="mt-0.5 text-[10px] text-slate-400">{tool.reason}</p>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        </div>

        {/* Center: Tabbed Orchestrator Chat & Proposal Approval Center */}
        <div className="flex flex-col rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900 h-[720px] overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-4 py-2.5 dark:border-slate-800">
            <div className="inline-flex rounded-lg bg-slate-100 p-0.5 dark:bg-slate-800">
              <button
                type="button"
                onClick={() => setCenterTab('chat')}
                className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1 text-xs font-semibold transition ${
                  centerTab === 'chat'
                    ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-900 dark:text-slate-100'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                <MessageSquare className="h-3.5 w-3.5" />
                跨系统对话
              </button>
              <button
                type="button"
                onClick={() => setCenterTab('proposals')}
                className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1 text-xs font-semibold transition ${
                  centerTab === 'proposals'
                    ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-900 dark:text-slate-100'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                <ShieldCheck className="h-3.5 w-3.5" />
                提案审批中心
                {pendingCount > 0 && (
                  <span className="rounded-full bg-amber-500 px-1.5 py-0.5 font-mono text-[9px] font-bold text-white">
                    {pendingCount}
                  </span>
                )}
              </button>
            </div>

            {centerTab === 'chat' && messages.length > 0 && (
              <button
                type="button"
                onClick={() => void handleClear()}
                className="inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] text-slate-400 hover:bg-rose-500/10 hover:text-rose-500"
              >
                <Trash2 className="h-3.5 w-3.5" />
                清空会话
              </button>
            )}
            {centerTab === 'proposals' && (
              <select
                value={proposalFilter}
                onChange={(e) => setProposalFilter(e.target.value as '' | ActionProposalStatus)}
                className="rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] dark:border-slate-700 dark:bg-slate-800"
              >
                <option value="">全部状态</option>
                <option value="PENDING_APPROVAL">PENDING_APPROVAL 待审批</option>
                <option value="APPROVED">APPROVED 已批准</option>
                <option value="EXECUTED">EXECUTED 已执行</option>
                <option value="REJECTED">REJECTED 已驳回</option>
                <option value="EXPIRED">EXPIRED 已过期</option>
              </select>
            )}
          </div>

          {centerTab === 'chat' ? (
            <>
              <div className="flex-1 overflow-y-auto p-4 space-y-4">
                {messages.length === 0 && (
                  <div className="space-y-4 py-6">
                    <div className="text-center">
                      <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-cyan-500/15 text-cyan-600 dark:text-cyan-400">
                        <Sparkles className="h-6 w-6" />
                      </div>
                      <h3 className="mt-3 text-sm font-bold text-slate-900 dark:text-slate-100">
                        发起跨系统协同诊断与提案
                      </h3>
                      <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                        所有执行动作均通过服务端签发提案，经批准（高风险需双人复核）后原子执行。
                      </p>
                    </div>
                    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                      {prompts.map((item) => (
                        <button
                          key={item.title}
                          type="button"
                          disabled={!canChat}
                          onClick={() => void handleSend(item.prompt)}
                          className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 text-left transition hover:border-cyan-500 hover:bg-cyan-500/5 disabled:opacity-50 dark:border-slate-800 dark:bg-slate-950/60"
                        >
                          <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                            {item.title}
                          </div>
                          <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400 line-clamp-2">
                            {item.prompt}
                          </p>
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {messages.map((msg) => (
                  <div
                    key={msg.id}
                    className={`rounded-2xl p-3.5 text-xs ${
                      msg.role === 'user'
                        ? 'ml-12 bg-cyan-600 text-white'
                        : 'mr-4 border border-slate-200 bg-slate-50 text-slate-800 dark:border-slate-800 dark:bg-slate-950/70 dark:text-slate-200'
                    }`}
                  >
                    {msg.degraded && (
                      <div className="mb-2 flex items-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-800 dark:text-amber-200">
                        <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-500" />
                        <span>
                          已降级至内置实时规则引擎：{msg.degradeReason ?? '外部 LLM 未启用或不可用'}
                        </span>
                      </div>
                    )}
                    <div className="whitespace-pre-wrap leading-relaxed">{msg.content}</div>

                    {msg.usedTools && msg.usedTools.length > 0 && (
                      <div className="mt-2.5 flex flex-wrap gap-1.5">
                        {msg.usedTools.map((t) => (
                          <span
                            key={t}
                            className="rounded bg-slate-200/80 px-1.5 py-0.5 font-mono text-[10px] text-slate-600 dark:bg-slate-800 dark:text-slate-300"
                          >
                            {t}
                          </span>
                        ))}
                      </div>
                    )}

                    {msg.reasoningSteps && msg.reasoningSteps.length > 0 && (
                      <div className="mt-3 border-t border-slate-200/80 pt-2 dark:border-slate-800">
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedSteps((prev) => ({ ...prev, [msg.id]: !prev[msg.id] }))
                          }
                          className="flex items-center gap-1 text-[11px] font-semibold text-cyan-600 dark:text-cyan-400"
                        >
                          {expandedSteps[msg.id] ? (
                            <ChevronDown className="h-3.5 w-3.5" />
                          ) : (
                            <ChevronRight className="h-3.5 w-3.5" />
                          )}
                          跨系统推理证据链 ({msg.reasoningSteps.length} 步)
                        </button>
                        {expandedSteps[msg.id] && (
                          <div className="mt-2 space-y-1.5">
                            {msg.reasoningSteps.map((st) => (
                              <div
                                key={st.step}
                                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] dark:border-slate-800 dark:bg-slate-900"
                              >
                                <span className="font-mono font-bold text-cyan-600 dark:text-cyan-400">
                                  #{st.step} [{st.system}]
                                </span>{' '}
                                <span className="font-medium text-slate-800 dark:text-slate-200">
                                  {st.action}：
                                </span>
                                <span className="text-slate-600 dark:text-slate-400">
                                  {st.finding}
                                </span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}

                    {msg.proposals && msg.proposals.length > 0 && (
                      <div className="mt-3 space-y-2">
                        {msg.proposals.map((p) => {
                          const fresh = proposals.find((x) => x.id === p.id) ?? p;
                          return renderProposalCard(fresh);
                        })}
                      </div>
                    )}
                  </div>
                ))}

                {busy && (
                  <div className="flex items-center gap-2 text-xs text-slate-400">
                    <Loader2 className="h-4 w-4 animate-spin text-cyan-500" />
                    正在并行查询跨系统实时事实源并生成服务端提案…
                  </div>
                )}
                <div ref={endRef} />
              </div>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void handleSend(input);
                }}
                className="flex items-center gap-2 border-t border-slate-200 p-3 dark:border-slate-800"
              >
                <input
                  disabled={!canChat}
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  placeholder={canChat ? '输入跨系统协同问题…' : '当前角色无对话权限'}
                  className="flex-1 rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs outline-none focus:border-cyan-500 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                />
                <button
                  type="submit"
                  disabled={busy || !input.trim() || !canChat}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-cyan-600 px-4 py-2 text-xs font-semibold text-white hover:bg-cyan-500 disabled:opacity-50"
                >
                  <Send className="h-3.5 w-3.5" />
                  发送
                </button>
              </form>
            </>
          ) : (
            <div className="flex-1 overflow-y-auto p-4 space-y-3">
              {proposals.length === 0 ? (
                <div className="flex h-full flex-col items-center justify-center text-center text-xs text-slate-400">
                  <Bot className="mb-2 h-8 w-8 text-slate-300 dark:text-slate-700" />
                  暂无符合筛选条件的 AI 行动提案
                </div>
              ) : (
                proposals.map(renderProposalCard)
              )}
            </div>
          )}
        </div>

        {/* Right: BYOK LLM Configuration (Never displays/prefills API key) */}
        <form
          onSubmit={handleSaveSettings}
          className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900 space-y-4 h-fit"
        >
          <div className="flex items-center justify-between border-b border-slate-200 pb-3 dark:border-slate-800">
            <div className="flex items-center gap-2">
              <Settings2 className="h-4 w-4 text-cyan-500" />
              <h3 className="text-xs font-bold text-slate-900 dark:text-slate-100">
                LLM 引擎配置 (BYOK)
              </h3>
            </div>
            <span
              className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                settings.hasApiKey
                  ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                  : 'bg-slate-200 text-slate-600 dark:bg-slate-800 dark:text-slate-400'
              }`}
            >
              {settings.hasApiKey ? '密钥已配置' : '未配置密钥'}
            </span>
          </div>

          {!byokEditable && (
            <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-2.5 text-[11px] text-amber-800 dark:text-amber-200">
              {!canConfigureAi
                ? '仅管理员可修改外部 LLM 接入配置（当前只读）。'
                : 'FEATURE_BYOK_ENABLED 开关当前已关闭，系统默认仅使用内置确定性推理引擎。'}
            </div>
          )}

          <div className="space-y-2 text-xs">
            <label
              className={`flex cursor-pointer items-start gap-2.5 rounded-xl border p-3 ${
                settings.provider === 'builtin'
                  ? 'border-cyan-500 bg-cyan-500/10'
                  : 'border-slate-200 dark:border-slate-800'
              }`}
            >
              <input
                type="radio"
                name="provider"
                disabled={!byokEditable}
                checked={settings.provider === 'builtin'}
                onChange={() => setSettings({ ...settings, provider: 'builtin' })}
                className="mt-0.5 accent-cyan-500"
              />
              <div>
                <div className="font-semibold text-slate-900 dark:text-slate-100">
                  内置实时数据推理引擎
                </div>
                <p className="mt-0.5 text-[10px] text-slate-500 dark:text-slate-400">
                  零外网依赖，直接基于 SQLite 实时单据与规则生成推理链与提案。
                </p>
              </div>
            </label>

            <label
              className={`flex cursor-pointer items-start gap-2.5 rounded-xl border p-3 ${
                settings.provider === 'openai_compatible'
                  ? 'border-cyan-500 bg-cyan-500/10'
                  : 'border-slate-200 dark:border-slate-800'
              }`}
            >
              <input
                type="radio"
                name="provider"
                disabled={!byokEditable}
                checked={settings.provider === 'openai_compatible'}
                onChange={() => setSettings({ ...settings, provider: 'openai_compatible' })}
                className="mt-0.5 accent-cyan-500"
              />
              <div>
                <div className="font-semibold text-slate-900 dark:text-slate-100">
                  OpenAI 兼容 API（经 SSRF 网关）
                </div>
                <p className="mt-0.5 text-[10px] text-slate-500 dark:text-slate-400">
                  仅允许 HTTPS 白名单域名，密钥采用信封加密存储，永不回显。
                </p>
              </div>
            </label>
          </div>

          {settings.provider === 'openai_compatible' && (
            <div className="space-y-3 text-xs pt-1">
              <div>
                <label className="mb-1 block font-medium text-slate-600 dark:text-slate-300">
                  Base URL
                </label>
                <input
                  disabled={!byokEditable}
                  value={settings.baseUrl}
                  onChange={(e) => setSettings({ ...settings, baseUrl: e.target.value })}
                  placeholder="https://api.openai.com/v1"
                  className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-[11px] outline-none focus:border-cyan-500 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="mb-1 block font-medium text-slate-600 dark:text-slate-300">
                  模型名称 (Model)
                </label>
                <input
                  disabled={!byokEditable}
                  value={settings.model}
                  onChange={(e) => setSettings({ ...settings, model: e.target.value })}
                  placeholder="gpt-4o-mini"
                  className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-[11px] outline-none focus:border-cyan-500 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="mb-1 block font-medium text-slate-600 dark:text-slate-300">
                  API Key（留空则保持已存密钥不变）
                </label>
                <input
                  type="password"
                  autoComplete="new-password"
                  disabled={!byokEditable}
                  value={settings.apiKey}
                  onChange={(e) => setSettings({ ...settings, apiKey: e.target.value })}
                  placeholder="输入新密钥以覆盖"
                  className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-[11px] outline-none focus:border-cyan-500 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                />
              </div>
            </div>
          )}

          {settingsNotice && (
            <div className="rounded-lg bg-cyan-500/10 px-3 py-2 text-[11px] text-cyan-700 dark:text-cyan-300">
              {settingsNotice}
            </div>
          )}

          <button
            type="submit"
            disabled={savingSettings || !byokEditable}
            className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg bg-cyan-600 px-3 py-2 text-xs font-semibold text-white hover:bg-cyan-500 disabled:opacity-50"
          >
            {savingSettings ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Cpu className="h-3.5 w-3.5" />
            )}
            保存引擎配置
          </button>
        </form>
      </div>
    </div>
  );
}
