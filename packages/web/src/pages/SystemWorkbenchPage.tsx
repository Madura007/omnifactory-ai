import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  Bot,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  FastForward,
  KeyRound,
  Layers,
  Loader2,
  Play,
  Plus,
  Power,
  RefreshCw,
  Search,
  Send,
  ShieldAlert,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import {
  SYSTEM_GROUPS,
  SYSTEM_MAP,
  canApproveRisk,
  type ActionProposal,
  type AiMessage,
  type SystemCode,
  type SystemRecord,
} from '@omnifactory/shared';
import { api, ApiError } from '../api/client';
import { usePlatform } from '../context/PlatformContext';
import { SystemSpecificWidgets } from '../components/SystemSpecificWidgets';

const STATUS_OPTIONS = [
  'OPEN',
  'IN_PROGRESS',
  'HOLD',
  'PASS',
  'COMPLETED',
  'DELAYED',
  'ALARM',
];

const PAGE_SIZES = [20, 50, 100, 200];

function getStatusBadgeClass(status: string): string {
  if (/PASS|DONE|COMPLET|RELEAS|SHIP|CLOSE|SYNC|OK|APPROV/i.test(status)) {
    return 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300';
  }
  if (/HOLD|WAIT|PEND|DELAY|WARN|REVIEW/i.test(status)) {
    return 'bg-amber-500/15 text-amber-700 dark:text-amber-300';
  }
  if (/FAIL|ALARM|CRIT|BLOCK|ERROR|FAULT|NG/i.test(status)) {
    return 'bg-rose-500/15 text-rose-700 dark:text-rose-300';
  }
  return 'bg-cyan-500/15 text-cyan-700 dark:text-cyan-300';
}

function getPriorityBadge(priority: SystemRecord['priority']): { label: string; cls: string } {
  switch (priority) {
    case 'critical':
      return { label: '紧急', cls: 'text-rose-600 dark:text-rose-400 font-bold' };
    case 'high':
      return { label: '高', cls: 'text-amber-600 dark:text-amber-400 font-semibold' };
    case 'low':
      return { label: '低', cls: 'text-slate-400' };
    default:
      return { label: '正常', cls: 'text-slate-600 dark:text-slate-300' };
  }
}

export function SystemWorkbenchPage() {
  const { code: rawCode } = useParams<{ code: string }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const upperCode = (rawCode?.toUpperCase() || 'MES') as SystemCode;
  const sysDef = SYSTEM_MAP[upperCode];

  const {
    user,
    appMode,
    hasPermission,
    activeSystems,
    toggleSystem,
    saving,
    dataVersion,
    bumpDataVersion,
  } = usePlatform();

  const isEnabled = activeSystems.includes(upperCode);
  const canWrite = hasPermission('systems:write');
  const canAdvance = hasPermission('systems:advance');
  const canDelete = hasPermission('systems:delete');
  const canWorkspaceWrite = hasPermission('workspace:write');
  const canChat = hasPermission('ai:chat');

  // URL-synced pagination & filters
  const page = Math.max(1, Number(searchParams.get('page') ?? '1') || 1);
  const limitRaw = Number(searchParams.get('limit') ?? '50') || 50;
  const limit = PAGE_SIZES.includes(limitRaw) ? limitRaw : 50;
  const search = searchParams.get('search') ?? '';
  const statusFilter = searchParams.get('status') ?? '';

  const [searchDraft, setSearchDraft] = useState(search);
  const [activeStepFilter, setActiveStepFilter] = useState<number | null>(null);

  const [records, setRecords] = useState<SystemRecord[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [errorRequestId, setErrorRequestId] = useState<string | null>(null);
  const [conflictBanner, setConflictBanner] = useState<string | null>(null);

  const [selectedRecord, setSelectedRecord] = useState<SystemRecord | null>(null);
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [creating, setCreating] = useState(false);
  const [newRec, setNewRec] = useState({
    recordNo: '',
    title: '',
    status: 'IN_PROGRESS',
    priority: 'normal' as SystemRecord['priority'],
    owner: user?.displayName ?? '',
    quantity: '',
    unit: '',
    batchNo: '',
  });

  // Embedded System AI Copilot state (server-authoritative proposals)
  const [aiMessages, setAiMessages] = useState<AiMessage[]>([]);
  const [proposals, setProposals] = useState<Record<string, ActionProposal>>({});
  const [aiPrompt, setAiPrompt] = useState('');
  const [aiBusy, setAiBusy] = useState(false);
  const [expandedSteps, setExpandedSteps] = useState<Record<string, boolean>>({});
  const [busyProposalId, setBusyProposalId] = useState<string | null>(null);

  useEffect(() => {
    setSearchDraft(search);
  }, [search]);

  const updateUrlParams = useCallback(
    (patch: Record<string, string | number | null>) => {
      const next = new URLSearchParams(searchParams);
      for (const [k, v] of Object.entries(patch)) {
        if (v === null || v === '') next.delete(k);
        else next.set(k, String(v));
      }
      setSearchParams(next, { replace: true });
    },
    [searchParams, setSearchParams],
  );

  const loadRecords = useCallback(async () => {
    if (!sysDef) return;
    setLoading(true);
    setError(null);
    setErrorRequestId(null);
    try {
      const res = await api.getSystemRecords(upperCode, {
        status: statusFilter || undefined,
        search: search || undefined,
        limit,
        offset: (page - 1) * limit,
      });
      setRecords(res.records);
      setTotal(res.pagination.total);
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
        setErrorRequestId(err.requestId ?? null);
      } else {
        setError(err instanceof Error ? err.message : '加载单据失败');
      }
    } finally {
      setLoading(false);
    }
  }, [upperCode, sysDef, statusFilter, search, limit, page]);

  const loadProposals = useCallback(async () => {
    if (!sysDef) return;
    try {
      const list = await api.getAiProposals();
      const map: Record<string, ActionProposal> = {};
      for (const p of list) {
        if (p.targetSystem === upperCode) map[p.id] = p;
      }
      setProposals(map);
    } catch {
      // non-fatal
    }
  }, [upperCode, sysDef]);

  useEffect(() => {
    setActiveStepFilter(null);
    setSelectedRecord(null);
    setConflictBanner(null);
    setAiMessages([]);
  }, [upperCode]);

  useEffect(() => {
    void loadRecords();
    void loadProposals();
  }, [loadRecords, loadProposals, dataVersion]);

  const visibleRecords = useMemo(() => {
    if (activeStepFilter === null) return records;
    return records.filter((r) => r.stepIndex === activeStepFilter);
  }, [records, activeStepFilter]);

  const uniqueStatuses = useMemo(() => {
    return Array.from(new Set([...STATUS_OPTIONS, ...records.map((r) => r.status)])).sort();
  }, [records]);

  if (!sysDef) {
    return (
      <div className="p-8 text-center">
        <h2 className="text-xl font-bold text-slate-900 dark:text-slate-100">
          未知系统编码: {rawCode}
        </h2>
        <Link
          to="/"
          className="mt-4 inline-flex items-center gap-1 text-sm text-cyan-600 hover:underline"
        >
          返回控制塔首页
        </Link>
      </div>
    );
  }

  const groupMeta = SYSTEM_GROUPS[sysDef.group];
  const totalPages = Math.max(1, Math.ceil(total / limit));

  const handleMutationError = (err: unknown, fallback: string) => {
    if (err instanceof ApiError && err.status === 409) {
      setConflictBanner(
        `版本冲突 (409 ${err.code})：该单据已被他人修改，请先刷新最新数据后再操作。${
          err.requestId ? ` [requestId: ${err.requestId}]` : ''
        }`,
      );
      return;
    }
    if (err instanceof ApiError) {
      setError(err.message);
      setErrorRequestId(err.requestId ?? null);
    } else {
      setError(err instanceof Error ? err.message : fallback);
    }
  };

  const handleAdvance = async (rec: SystemRecord) => {
    if (!canAdvance) return;
    setConflictBanner(null);
    try {
      const updated = await api.advanceSystemRecord(upperCode, rec.id, rec.rowVersion);
      setRecords((prev) => prev.map((r) => (r.id === updated.id ? updated : r)));
      if (selectedRecord?.id === updated.id) setSelectedRecord(updated);
      bumpDataVersion();
    } catch (err) {
      handleMutationError(err, '推进工序失败');
    }
  };

  const handleStatusChange = async (rec: SystemRecord, nextStatus: string) => {
    if (!canWrite) return;
    setConflictBanner(null);
    try {
      const updated = await api.updateSystemRecord(upperCode, rec.id, {
        status: nextStatus,
        rowVersion: rec.rowVersion,
      });
      setRecords((prev) => prev.map((r) => (r.id === updated.id ? updated : r)));
      if (selectedRecord?.id === updated.id) setSelectedRecord(updated);
      bumpDataVersion();
    } catch (err) {
      handleMutationError(err, '更新状态失败');
    }
  };

  const handleDelete = async (rec: SystemRecord) => {
    if (!canDelete) return;
    if (!window.confirm(`确定删除单据 ${rec.recordNo} 吗？`)) return;
    setConflictBanner(null);
    try {
      await api.deleteSystemRecord(upperCode, rec.id);
      setRecords((prev) => prev.filter((r) => r.id !== rec.id));
      setTotal((t) => Math.max(0, t - 1));
      if (selectedRecord?.id === rec.id) setSelectedRecord(null);
      bumpDataVersion();
    } catch (err) {
      handleMutationError(err, '删除单据失败');
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canWrite || !newRec.title.trim()) return;
    setCreating(true);
    try {
      const created = await api.createSystemRecord(upperCode, {
        recordNo: newRec.recordNo.trim() || `${upperCode}-${Date.now().toString().slice(-5)}`,
        title: newRec.title.trim(),
        status: newRec.status,
        stepIndex: 0,
        priority: newRec.priority,
        owner: newRec.owner.trim() || user?.displayName || 'operator',
        quantity: newRec.quantity ? Number(newRec.quantity) : undefined,
        unit: newRec.unit.trim() || undefined,
        batchNo: newRec.batchNo.trim() || undefined,
        payload: { createdFrom: 'workbench' },
      });
      setRecords((prev) => [created, ...prev]);
      setTotal((t) => t + 1);
      setShowCreateModal(false);
      setNewRec({
        recordNo: '',
        title: '',
        status: 'IN_PROGRESS',
        priority: 'normal',
        owner: user?.displayName ?? '',
        quantity: '',
        unit: '',
        batchNo: '',
      });
      bumpDataVersion();
    } catch (err) {
      handleMutationError(err, '创建单据失败');
    } finally {
      setCreating(false);
    }
  };

  const handleAskCopilot = async (promptText: string, skillId?: string) => {
    const trimmed = promptText.trim();
    if (!trimmed || aiBusy || !canChat) return;
    setAiBusy(true);
    setAiPrompt('');
    const userMsg: AiMessage = {
      id: `local-${Date.now()}`,
      sessionId: `sys-${upperCode}`,
      role: 'user',
      content: trimmed,
      mode: 'builtin_live_data',
      activeSystems,
      focusedSystem: upperCode,
      createdAt: new Date().toISOString(),
    };
    setAiMessages((prev) => [...prev, userMsg]);

    try {
      const reply = await api.aiSystemCopilot({
        systemCode: upperCode,
        prompt: trimmed,
        skillId,
        sessionId: `sys-${upperCode}`,
      });
      setAiMessages((prev) => [...prev, reply]);
      if (reply.proposals && reply.proposals.length > 0) {
        setProposals((prev) => {
          const next = { ...prev };
          for (const p of reply.proposals!) next[p.id] = p;
          return next;
        });
      }
      await loadProposals();
    } catch (err) {
      setAiMessages((prev) => [
        ...prev,
        {
          id: `err-${Date.now()}`,
          sessionId: `sys-${upperCode}`,
          role: 'assistant',
          content: `调用系统 AI 助手失败：${err instanceof Error ? err.message : '未知错误'}`,
          mode: 'builtin_live_data',
          activeSystems,
          focusedSystem: upperCode,
          createdAt: new Date().toISOString(),
        },
      ]);
    } finally {
      setAiBusy(false);
    }
  };

  const handleApproveProposal = async (p: ActionProposal) => {
    setBusyProposalId(p.id);
    try {
      const updated = await api.approveProposal(p.id);
      setProposals((prev) => ({ ...prev, [updated.id]: updated }));
    } catch (err) {
      handleMutationError(err, '批准提案失败');
    } finally {
      setBusyProposalId(null);
    }
  };

  const handleRejectProposal = async (p: ActionProposal) => {
    const reason = window.prompt('请输入驳回原因（可选）：', '') ?? '';
    setBusyProposalId(p.id);
    try {
      const updated = await api.rejectProposal(p.id, reason);
      setProposals((prev) => ({ ...prev, [updated.id]: updated }));
    } catch (err) {
      handleMutationError(err, '驳回提案失败');
    } finally {
      setBusyProposalId(null);
    }
  };

  const handleExecuteProposal = async (p: ActionProposal) => {
    setBusyProposalId(p.id);
    try {
      const res = await api.executeProposal(p.id);
      if (res.proposal) {
        setProposals((prev) => ({ ...prev, [res.proposal!.id]: res.proposal! }));
      } else {
        await loadProposals();
      }
      await loadRecords();
      bumpDataVersion();
    } catch (err) {
      handleMutationError(err, '执行提案失败');
    } finally {
      setBusyProposalId(null);
    }
  };

  const renderProposalCard = (proposal: ActionProposal) => {
    const isHigh = proposal.riskLevel === 'high';
    const isSelf = Boolean(user && proposal.proposerId === user.id);
    const canApprove = user ? canApproveRisk(user.role, proposal.riskLevel) : false;
    const dualBlocked = isHigh && isSelf;
    const isBusy = busyProposalId === proposal.id;

    return (
      <div
        key={proposal.id}
        className="rounded-lg border border-cyan-500/30 bg-white p-2.5 text-[11px] dark:bg-slate-900 space-y-1.5"
      >
        <div className="flex items-start justify-between gap-2">
          <span className="font-semibold text-slate-900 dark:text-slate-100">
            {proposal.title}
          </span>
          <span className="shrink-0 rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[9px] font-semibold text-slate-700 dark:bg-slate-800 dark:text-slate-300">
            {proposal.status}
          </span>
        </div>
        <p className="text-[10px] text-slate-500 dark:text-slate-400">{proposal.description}</p>
        <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
          <span
            className={`inline-flex items-center gap-0.5 font-semibold ${
              isHigh ? 'text-rose-500' : proposal.riskLevel === 'medium' ? 'text-amber-500' : 'text-emerald-500'
            }`}
          >
            <ShieldAlert className="h-3 w-3" />
            {proposal.riskLevel}
          </span>
          {isHigh && (
            <span className="rounded bg-rose-500/15 px-1.5 py-0.5 font-semibold text-rose-600 dark:text-rose-300">
              需双人复核
            </span>
          )}
        </div>

        {proposal.status === 'PENDING_APPROVAL' && (
          <div className="flex flex-wrap gap-1.5 pt-1">
            <button
              type="button"
              disabled={isBusy || !canApprove || dualBlocked}
              title={dualBlocked ? '高风险提案不可自批' : !canApprove ? '当前角色无审批权限' : undefined}
              onClick={() => void handleApproveProposal(proposal)}
              className="rounded bg-emerald-600 px-2 py-1 text-[10px] font-semibold text-white hover:bg-emerald-500 disabled:opacity-40"
            >
              批准
            </button>
            <button
              type="button"
              disabled={isBusy || !canApprove}
              onClick={() => void handleRejectProposal(proposal)}
              className="rounded border border-rose-500/30 px-2 py-1 text-[10px] font-semibold text-rose-600 hover:bg-rose-500/10 disabled:opacity-40 dark:text-rose-300"
            >
              驳回
            </button>
          </div>
        )}

        {proposal.status === 'APPROVED' && (
          <button
            type="button"
            disabled={isBusy}
            onClick={() => void handleExecuteProposal(proposal)}
            className="mt-1 inline-flex items-center gap-1 rounded bg-cyan-600 px-2.5 py-1 text-[10px] font-semibold text-white hover:bg-cyan-500 disabled:opacity-50"
          >
            {isBusy && <Loader2 className="h-3 w-3 animate-spin" />}
            执行提案
          </button>
        )}

        {proposal.status === 'EXECUTED' && (
          <div className="flex items-center gap-1 text-[10px] font-semibold text-emerald-600 dark:text-emerald-400">
            <CheckCircle2 className="h-3.5 w-3.5" />
            {proposal.executionResult ?? '已执行'}
          </div>
        )}
      </div>
    );
  };

  // Production-safe skills (avoid hardcoded demo record references in production mode)
  const displayedSkills = sysDef.aiSkills.map((skill) => ({
    ...skill,
    prompt:
      appMode === 'production'
        ? `基于 ${sysDef.code} 当前实时单据，执行「${skill.title}」并给出可执行建议。`
        : skill.prompt,
  }));

  return (
    <div className="space-y-5 of-fade-in">
      {/* Disabled Banner */}
      {!isEnabled && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3">
          <div className="flex items-center gap-2.5 text-sm text-amber-800 dark:text-amber-200">
            <AlertCircle className="h-4 w-4 shrink-0 text-amber-500" />
            <span>
              <strong>{sysDef.code}</strong> 当前未在租户组合中启用，您正在预览其业务蓝图。
            </span>
          </div>
          {canWorkspaceWrite && (
            <button
              type="button"
              disabled={saving}
              onClick={() => void toggleSystem(upperCode)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-amber-600 disabled:opacity-60"
            >
              <Power className="h-3.5 w-3.5" />
              启用此系统
            </button>
          )}
        </div>
      )}

      {/* Optimistic Concurrency Conflict Banner */}
      {conflictBanner && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/50 bg-amber-500/15 px-4 py-3 text-xs text-amber-900 dark:text-amber-100">
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0 text-amber-500" />
            <span>{conflictBanner}</span>
          </div>
          <button
            type="button"
            onClick={() => {
              setConflictBanner(null);
              void loadRecords();
            }}
            className="inline-flex items-center gap-1 rounded-lg bg-amber-500 px-3 py-1.5 font-semibold text-white hover:bg-amber-600"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            刷新最新数据
          </button>
        </div>
      )}

      {/* Header */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-2.5 max-w-3xl">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className="rounded-lg px-2.5 py-1 font-mono text-sm font-bold text-white shadow-sm"
                style={{ backgroundColor: sysDef.color }}
              >
                {sysDef.code}
              </span>
              <span
                className="rounded-md px-2 py-0.5 text-[11px] font-semibold"
                style={{ backgroundColor: `${groupMeta.color}18`, color: groupMeta.color }}
              >
                {groupMeta.name}
              </span>
              <span
                className={`rounded-md px-2 py-0.5 text-[11px] font-semibold ${
                  isEnabled
                    ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                    : 'bg-slate-200 text-slate-600 dark:bg-slate-800 dark:text-slate-400'
                }`}
              >
                {isEnabled ? '已启用' : '蓝图预览'}
              </span>
              {!canWrite && (
                <span className="rounded-md bg-slate-200 px-2 py-0.5 text-[11px] font-semibold text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                  只读模式
                </span>
              )}
            </div>

            <div>
              <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-100">
                {sysDef.name}
                <span className="ml-2.5 text-sm font-normal text-slate-500 dark:text-slate-400">
                  {sysDef.englishName}
                </span>
              </h1>
              <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">{sysDef.tagline}</p>
            </div>

            <div className="flex flex-wrap gap-2">
              {sysDef.valuePillars.map((pillar) => (
                <span
                  key={pillar}
                  className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-3 py-1 text-[11px] text-slate-700 dark:border-slate-700 dark:bg-slate-800/70 dark:text-slate-300"
                >
                  <CheckCircle2 className="h-3 w-3 shrink-0" style={{ color: sysDef.color }} />
                  {pillar}
                </span>
              ))}
            </div>
          </div>

          <div className="flex flex-col items-end gap-2.5">
            <div className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800">
              <KeyRound className="h-3.5 w-3.5 text-cyan-500" />
              <span className="text-slate-500 dark:text-slate-400">核心主键:</span>
              <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                {sysDef.primaryKeys.join(' · ')}
              </span>
            </div>
            {canWrite && (
              <button
                type="button"
                onClick={() => setShowCreateModal(true)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-cyan-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-cyan-500 shadow-sm"
              >
                <Plus className="h-4 w-4" />
                新建单据
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Interactive 5-Step Business Process Bar */}
      <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
        <div className="mb-2.5 flex items-center justify-between">
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-300">
            <Layers className="h-4 w-4 text-cyan-500" />
            端到端业务流程阶段（点击可按当前页阶段筛选单据）
          </div>
          {activeStepFilter !== null && (
            <button
              type="button"
              onClick={() => setActiveStepFilter(null)}
              className="text-xs font-medium text-cyan-600 hover:underline dark:text-cyan-400"
            >
              清除阶段筛选
            </button>
          )}
        </div>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
          {sysDef.workflowSteps.map((stepName, idx) => {
            const count = records.filter((r) => r.stepIndex === idx).length;
            const active = activeStepFilter === idx;
            return (
              <button
                key={stepName}
                type="button"
                onClick={() => setActiveStepFilter(active ? null : idx)}
                className={`relative flex flex-col items-start rounded-xl border px-3 py-2.5 text-left transition-all ${
                  active
                    ? 'border-cyan-500 bg-cyan-500/10 ring-1 ring-cyan-500/30'
                    : 'border-slate-200 bg-slate-50/70 hover:border-slate-300 dark:border-slate-800 dark:bg-slate-950/50 dark:hover:border-slate-700'
                }`}
              >
                <div className="flex w-full items-center justify-between">
                  <span className="font-mono text-[10px] font-bold text-slate-400">
                    STEP 0{idx + 1}
                  </span>
                  <span
                    className={`rounded-full px-1.5 py-0.5 font-mono text-[10px] font-semibold ${
                      count > 0
                        ? 'bg-cyan-500/15 text-cyan-700 dark:text-cyan-300'
                        : 'bg-slate-200 text-slate-500 dark:bg-slate-800 dark:text-slate-500'
                    }`}
                  >
                    {count}
                  </span>
                </div>
                <div className="mt-1 text-xs font-semibold text-slate-900 dark:text-slate-100">
                  {stepName}
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Domain Specific Charts (100% live record driven) */}
      <SystemSpecificWidgets code={upperCode} records={records} />

      {/* Main Split: Paginated Records Table + Embedded System AI Copilot */}
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-[1fr_380px]">
        {/* Records Table */}
        <div className="rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900 overflow-hidden flex flex-col">
          <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-slate-200 px-4 py-3 dark:border-slate-800">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              实时业务单据台账
              <span className="ml-2 font-mono text-xs font-normal text-slate-500">
                (共 {total} 条)
              </span>
            </h2>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                updateUrlParams({ search: searchDraft.trim() || null, page: 1 });
              }}
              className="flex flex-wrap items-center gap-2"
            >
              <div className="relative">
                <Search className="absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                <input
                  value={searchDraft}
                  onChange={(e) => setSearchDraft(e.target.value)}
                  placeholder="搜索单号、标题、批次..."
                  className="w-48 rounded-lg border border-slate-200 bg-slate-50 py-1.5 pl-8 pr-2.5 text-xs text-slate-900 outline-none focus:border-cyan-500 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                />
              </div>
              <select
                value={statusFilter}
                onChange={(e) => updateUrlParams({ status: e.target.value || null, page: 1 })}
                className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-800 outline-none focus:border-cyan-500 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              >
                <option value="">全部状态</option>
                {uniqueStatuses.map((st) => (
                  <option key={st} value={st}>
                    {st}
                  </option>
                ))}
              </select>
              <select
                value={limit}
                onChange={(e) => updateUrlParams({ limit: Number(e.target.value), page: 1 })}
                className="rounded-lg border border-slate-200 bg-slate-50 px-2 py-1.5 font-mono text-xs text-slate-800 outline-none focus:border-cyan-500 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              >
                {PAGE_SIZES.map((sz) => (
                  <option key={sz} value={sz}>
                    {sz}/页
                  </option>
                ))}
              </select>
            </form>
          </div>

          {error && (
            <div className="mx-4 mt-3 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
              {error}
              {errorRequestId && (
                <span className="ml-2 font-mono text-[10px] opacity-80">
                  (requestId: {errorRequestId})
                </span>
              )}
            </div>
          )}

          {loading ? (
            <div className="flex items-center justify-center py-16 text-slate-500">
              <Loader2 className="h-6 w-6 animate-spin text-cyan-500" />
            </div>
          ) : visibleRecords.length === 0 ? (
            <div className="py-14 text-center text-xs text-slate-400">
              当前筛选条件下暂无单据{canWrite ? '，可点击右上角「新建单据」。' : '。'}
            </div>
          ) : (
            <div className="overflow-x-auto flex-1">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-slate-500 dark:bg-slate-950/60 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="px-4 py-2.5 font-medium">单据编号</th>
                    <th className="px-4 py-2.5 font-medium">摘要</th>
                    <th className="px-4 py-2.5 font-medium">阶段</th>
                    <th className="px-4 py-2.5 font-medium">状态</th>
                    <th className="px-4 py-2.5 font-medium">优先级</th>
                    <th className="px-4 py-2.5 font-medium text-right">数量</th>
                    <th className="px-4 py-2.5 font-medium text-right">操作</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                  {visibleRecords.map((rec) => {
                    const pr = getPriorityBadge(rec.priority);
                    const stepLabel = sysDef.workflowSteps[rec.stepIndex] ?? `S${rec.stepIndex + 1}`;
                    return (
                      <tr
                        key={rec.id}
                        className="group hover:bg-slate-50 dark:hover:bg-slate-800/40 cursor-pointer"
                        onClick={() => setSelectedRecord(rec)}
                      >
                        <td className="px-4 py-3 font-mono font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                          {rec.recordNo}
                          <div className="text-[10px] font-normal text-slate-400">
                            {rec.batchNo ? `${rec.batchNo} · ` : ''}v{rec.rowVersion ?? 1}
                          </div>
                        </td>
                        <td className="px-4 py-3 text-slate-700 dark:text-slate-300 max-w-[240px]">
                          <div className="truncate font-medium">{rec.title}</div>
                          <div className="text-[10px] text-slate-400">负责人: {rec.owner}</div>
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap">
                          <span className="rounded bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                            {rec.stepIndex + 1}. {stepLabel}
                          </span>
                        </td>
                        <td
                          className="px-4 py-3 whitespace-nowrap"
                          onClick={(e) => e.stopPropagation()}
                        >
                          {canWrite ? (
                            <select
                              value={rec.status}
                              onChange={(e) => void handleStatusChange(rec, e.target.value)}
                              className={`rounded-md px-2 py-0.5 font-mono text-[10px] font-semibold outline-none cursor-pointer ${getStatusBadgeClass(rec.status)}`}
                            >
                              {Array.from(new Set([rec.status, ...STATUS_OPTIONS])).map((st) => (
                                <option
                                  key={st}
                                  value={st}
                                  className="bg-white text-slate-900 dark:bg-slate-900 dark:text-slate-100"
                                >
                                  {st}
                                </option>
                              ))}
                            </select>
                          ) : (
                            <span
                              className={`rounded-md px-2 py-0.5 font-mono text-[10px] font-semibold ${getStatusBadgeClass(rec.status)}`}
                            >
                              {rec.status}
                            </span>
                          )}
                        </td>
                        <td className={`px-4 py-3 whitespace-nowrap ${pr.cls}`}>{pr.label}</td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300 whitespace-nowrap">
                          {rec.quantity !== undefined ? `${rec.quantity}${rec.unit ?? ''}` : '—'}
                        </td>
                        <td
                          className="px-4 py-3 text-right whitespace-nowrap"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <div className="inline-flex items-center gap-1.5">
                            {canAdvance && (
                              <button
                                type="button"
                                onClick={() => void handleAdvance(rec)}
                                disabled={rec.stepIndex >= sysDef.workflowSteps.length - 1}
                                title="推进到下一工序"
                                className="inline-flex items-center gap-1 rounded-md border border-cyan-500/30 bg-cyan-500/10 px-2 py-1 text-[11px] font-semibold text-cyan-700 hover:bg-cyan-500/20 disabled:opacity-40 dark:text-cyan-300"
                              >
                                <FastForward className="h-3 w-3" />
                                推进
                              </button>
                            )}
                            {canDelete && (
                              <button
                                type="button"
                                onClick={() => void handleDelete(rec)}
                                title="删除单据"
                                className="rounded-md p-1 text-slate-400 hover:bg-rose-500/10 hover:text-rose-500"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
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

          {/* Pagination Bar */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 px-4 py-2.5 text-xs dark:border-slate-800">
            <span className="text-slate-500">
              第 {page} / {totalPages} 页 · 共 {total} 条单据
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => updateUrlParams({ page: page - 1 })}
                className="inline-flex items-center gap-1 rounded border border-slate-200 px-2.5 py-1 disabled:opacity-40 dark:border-slate-700"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
                上一页
              </button>
              <button
                type="button"
                disabled={page >= totalPages}
                onClick={() => updateUrlParams({ page: page + 1 })}
                className="inline-flex items-center gap-1 rounded border border-slate-200 px-2.5 py-1 disabled:opacity-40 dark:border-slate-700"
              >
                下一页
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </div>

        {/* Embedded System AI Copilot Panel */}
        <div className="flex flex-col rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900 overflow-hidden h-[610px]">
          <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3 dark:border-slate-800">
            <div className="flex items-center gap-2">
              <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-cyan-500/15 text-cyan-600 dark:text-cyan-400">
                <Bot className="h-4 w-4" />
              </div>
              <div>
                <h3 className="text-xs font-bold text-slate-900 dark:text-slate-100">
                  {sysDef.code} 专属 AI 助手
                </h3>
                <p className="text-[10px] text-slate-500 dark:text-slate-400">
                  服务端签发提案 · 批准后执行
                </p>
              </div>
            </div>
            <Sparkles className="h-4 w-4 text-cyan-500" />
          </div>

          {/* 3 One-Click AI Skills */}
          <div className="border-b border-slate-200 bg-slate-50/70 p-3 space-y-1.5 dark:border-slate-800 dark:bg-slate-950/50">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              快捷 AI 技能 ({displayedSkills.length})
            </div>
            {displayedSkills.map((skill) => (
              <button
                key={skill.id}
                type="button"
                disabled={aiBusy || !canChat}
                onClick={() => void handleAskCopilot(skill.prompt, skill.id)}
                className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-left transition hover:border-cyan-500 hover:bg-cyan-500/5 disabled:opacity-60 dark:border-slate-800 dark:bg-slate-900"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                    {skill.title}
                  </span>
                  <Play className="h-3 w-3 shrink-0 text-cyan-500" />
                </div>
                <p className="mt-0.5 text-[10px] text-slate-500 dark:text-slate-400 line-clamp-1">
                  {skill.description}
                </p>
              </button>
            ))}
          </div>

          {/* Messages & Server Proposals */}
          <div className="flex-1 overflow-y-auto p-3 space-y-3">
            {aiMessages.length === 0 && Object.keys(proposals).length === 0 ? (
              <div className="flex h-full flex-col items-center justify-center text-center text-xs text-slate-400 px-4">
                <Bot className="mb-2 h-8 w-8 text-slate-300 dark:text-slate-700" />
                <p>点击上方任意 AI 技能，或输入问题诊断 {sysDef.code} 当前实时业务单据。</p>
              </div>
            ) : (
              <>
                {aiMessages.map((msg) => (
                  <div
                    key={msg.id}
                    className={`rounded-xl p-3 text-xs ${
                      msg.role === 'user'
                        ? 'ml-6 bg-cyan-600 text-white'
                        : 'mr-2 border border-slate-200 bg-slate-50 text-slate-800 dark:border-slate-800 dark:bg-slate-950/70 dark:text-slate-200'
                    }`}
                  >
                    {msg.degraded && (
                      <div className="mb-2 flex items-center gap-1 rounded bg-amber-500/15 px-2 py-1 text-[10px] text-amber-700 dark:text-amber-300">
                        <AlertTriangle className="h-3 w-3 shrink-0" />
                        已降级至内置规则引擎：{msg.degradeReason ?? '外部 LLM 不可用'}
                      </div>
                    )}
                    <div className="whitespace-pre-wrap leading-relaxed">{msg.content}</div>

                    {msg.reasoningSteps && msg.reasoningSteps.length > 0 && (
                      <div className="mt-2.5 border-t border-slate-200/80 pt-2 dark:border-slate-800">
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedSteps((prev) => ({ ...prev, [msg.id]: !prev[msg.id] }))
                          }
                          className="flex items-center gap-1 text-[10px] font-semibold text-cyan-600 dark:text-cyan-400"
                        >
                          {expandedSteps[msg.id] ? (
                            <ChevronDown className="h-3 w-3" />
                          ) : (
                            <ChevronRight className="h-3 w-3" />
                          )}
                          查看推理链 ({msg.reasoningSteps.length} 步)
                        </button>
                        {expandedSteps[msg.id] && (
                          <div className="mt-1.5 space-y-1">
                            {msg.reasoningSteps.map((st) => (
                              <div
                                key={st.step}
                                className="rounded bg-white px-2 py-1 text-[10px] text-slate-600 dark:bg-slate-900 dark:text-slate-400"
                              >
                                <span className="font-mono font-semibold text-cyan-600 dark:text-cyan-400">
                                  [{st.system}]
                                </span>{' '}
                                {st.action}: {st.finding}
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}

                    {msg.proposals && msg.proposals.length > 0 && (
                      <div className="mt-2.5 space-y-1.5">
                        {msg.proposals.map((p) => renderProposalCard(proposals[p.id] ?? p))}
                      </div>
                    )}
                  </div>
                ))}

                {Object.values(proposals).length > 0 && aiMessages.length === 0 && (
                  <div className="space-y-2">
                    <div className="text-[10px] font-semibold text-slate-500">
                      待处理 / 历史提案 ({Object.values(proposals).length})
                    </div>
                    {Object.values(proposals).slice(0, 5).map(renderProposalCard)}
                  </div>
                )}
              </>
            )}
            {aiBusy && (
              <div className="flex items-center gap-2 text-xs text-slate-400">
                <Loader2 className="h-3.5 w-3.5 animate-spin text-cyan-500" />
                正在检索实时单据与规则…
              </div>
            )}
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleAskCopilot(aiPrompt);
            }}
            className="flex items-center gap-2 border-t border-slate-200 p-3 dark:border-slate-800"
          >
            <input
              disabled={!canChat}
              value={aiPrompt}
              onChange={(e) => setAiPrompt(e.target.value)}
              placeholder={canChat ? `向 ${sysDef.code} 助手提问...` : '无对话权限'}
              className="flex-1 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs outline-none focus:border-cyan-500 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
            />
            <button
              type="submit"
              disabled={aiBusy || !aiPrompt.trim() || !canChat}
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-cyan-600 text-white hover:bg-cyan-500 disabled:opacity-50"
            >
              <Send className="h-3.5 w-3.5" />
            </button>
          </form>
        </div>
      </div>

      {/* Bottom Upstream / Downstream Interface Contract Strip */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <h3 className="mb-3 text-xs font-bold text-slate-800 dark:text-slate-200">
            上游数据输入契约 ({sysDef.upstream.length})
          </h3>
          {sysDef.upstream.length === 0 ? (
            <div className="text-xs text-slate-400">当前为源头输入系统，无上游依赖。</div>
          ) : (
            <div className="space-y-2">
              {sysDef.upstream.map((iface) => {
                const peerEnabled = activeSystems.includes(iface.peer);
                return (
                  <Link
                    key={`up-${iface.peer}`}
                    to={`/systems/${iface.peer}`}
                    className={`flex items-center justify-between gap-3 rounded-lg border px-3 py-2 text-xs transition hover:border-cyan-500 ${
                      peerEnabled
                        ? 'border-emerald-500/30 bg-emerald-500/5'
                        : 'border-dashed border-amber-500/40 bg-amber-500/5'
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="rounded bg-slate-900 px-1.5 py-0.5 font-mono text-[10px] font-bold text-white dark:bg-slate-700">
                        {iface.peer}
                      </span>
                      <ArrowRight className="h-3 w-3 shrink-0 text-slate-400" />
                      <span className="truncate text-slate-700 dark:text-slate-300">
                        {iface.dataObjects}
                      </span>
                    </div>
                    <span
                      className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                        peerEnabled
                          ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                          : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                      }`}
                    >
                      {peerEnabled ? '直连启用' : '降级兜底'}
                    </span>
                  </Link>
                );
              })}
            </div>
          )}
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <h3 className="mb-3 text-xs font-bold text-slate-800 dark:text-slate-200">
            下游数据输出契约 ({sysDef.downstream.length})
          </h3>
          {sysDef.downstream.length === 0 ? (
            <div className="text-xs text-slate-400">当前为终端归档系统，无下游输出。</div>
          ) : (
            <div className="space-y-2">
              {sysDef.downstream.map((iface) => {
                const peerEnabled = activeSystems.includes(iface.peer);
                return (
                  <Link
                    key={`down-${iface.peer}`}
                    to={`/systems/${iface.peer}`}
                    className={`flex items-center justify-between gap-3 rounded-lg border px-3 py-2 text-xs transition hover:border-cyan-500 ${
                      peerEnabled
                        ? 'border-emerald-500/30 bg-emerald-500/5'
                        : 'border-dashed border-amber-500/40 bg-amber-500/5'
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="font-mono text-[10px] font-semibold text-slate-500">
                        {sysDef.code}
                      </span>
                      <ArrowRight className="h-3 w-3 shrink-0 text-slate-400" />
                      <span className="rounded bg-slate-900 px-1.5 py-0.5 font-mono text-[10px] font-bold text-white dark:bg-slate-700">
                        {iface.peer}
                      </span>
                      <span className="truncate text-slate-700 dark:text-slate-300">
                        {iface.dataObjects}
                      </span>
                    </div>
                    <span
                      className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                        peerEnabled
                          ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                          : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                      }`}
                    >
                      {peerEnabled ? '直连启用' : '降级兜底'}
                    </span>
                  </Link>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Record Detail Slide-Over Drawer */}
      {selectedRecord && (
        <div
          className="fixed inset-0 z-50 flex justify-end bg-slate-950/50 backdrop-blur-xs"
          onClick={() => setSelectedRecord(null)}
        >
          <div
            className="h-full w-full max-w-md border-l border-slate-200 bg-white p-6 shadow-2xl dark:border-slate-800 dark:bg-slate-900 overflow-y-auto of-drawer-enter"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-2 border-b border-slate-200 pb-4 dark:border-slate-800">
              <div>
                <div className="font-mono text-sm font-bold text-cyan-600 dark:text-cyan-400">
                  {selectedRecord.recordNo}
                  <span className="ml-2 text-xs text-slate-400">
                    v{selectedRecord.rowVersion ?? 1}
                  </span>
                </div>
                <h3 className="mt-1 text-base font-bold text-slate-900 dark:text-slate-100">
                  {selectedRecord.title}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setSelectedRecord(null)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="mt-4 space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-2.5">
                <div className="rounded-lg bg-slate-50 p-2.5 dark:bg-slate-950/60">
                  <div className="text-slate-400">当前状态</div>
                  <div className="mt-1 font-mono font-semibold text-slate-900 dark:text-slate-100">
                    {selectedRecord.status}
                  </div>
                </div>
                <div className="rounded-lg bg-slate-50 p-2.5 dark:bg-slate-950/60">
                  <div className="text-slate-400">责任人</div>
                  <div className="mt-1 font-semibold text-slate-900 dark:text-slate-100">
                    {selectedRecord.owner}
                  </div>
                </div>
                <div className="rounded-lg bg-slate-50 p-2.5 dark:bg-slate-950/60">
                  <div className="text-slate-400">关联批次</div>
                  <div className="mt-1 font-mono text-slate-900 dark:text-slate-100">
                    {selectedRecord.batchNo ?? '—'}
                  </div>
                </div>
                <div className="rounded-lg bg-slate-50 p-2.5 dark:bg-slate-950/60">
                  <div className="text-slate-400">数量</div>
                  <div className="mt-1 font-mono text-slate-900 dark:text-slate-100">
                    {selectedRecord.quantity !== undefined
                      ? `${selectedRecord.quantity} ${selectedRecord.unit ?? ''}`
                      : '—'}
                  </div>
                </div>
              </div>

              <div>
                <div className="mb-1.5 font-semibold text-slate-700 dark:text-slate-300">
                  扩展业务载荷 (Payload JSON)
                </div>
                <pre className="rounded-xl border border-slate-200 bg-slate-50 p-3 font-mono text-[11px] leading-relaxed text-slate-800 overflow-x-auto dark:border-slate-800 dark:bg-slate-950 dark:text-slate-300">
                  {JSON.stringify(selectedRecord.payload, null, 2)}
                </pre>
              </div>

              <div className="pt-2 flex gap-2">
                {canAdvance && (
                  <button
                    type="button"
                    onClick={() => void handleAdvance(selectedRecord)}
                    disabled={selectedRecord.stepIndex >= sysDef.workflowSteps.length - 1}
                    className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg bg-cyan-600 px-3 py-2 font-semibold text-white hover:bg-cyan-500 disabled:opacity-40"
                  >
                    <FastForward className="h-3.5 w-3.5" />
                    推进工序
                  </button>
                )}
                {canDelete && (
                  <button
                    type="button"
                    onClick={() => void handleDelete(selectedRecord)}
                    className="rounded-lg border border-rose-500/30 px-3 py-2 font-semibold text-rose-600 hover:bg-rose-500/10 dark:text-rose-400"
                  >
                    删除
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Create Record Modal */}
      {showCreateModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-sm"
          onClick={() => setShowCreateModal(false)}
        >
          <form
            onSubmit={handleCreate}
            className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl dark:border-slate-700 dark:bg-slate-900 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
                新建 {sysDef.code} 业务单据
              </h3>
              <button
                type="button"
                onClick={() => setShowCreateModal(false)}
                className="rounded p-1 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <label className="mb-1 block font-medium text-slate-600 dark:text-slate-300">
                  单据编号（留空自动生成）
                </label>
                <input
                  value={newRec.recordNo}
                  onChange={(e) => setNewRec({ ...newRec, recordNo: e.target.value })}
                  placeholder={`${sysDef.code}-001`}
                  className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono outline-none focus:border-cyan-500 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="mb-1 block font-medium text-slate-600 dark:text-slate-300">
                  单据摘要 *
                </label>
                <input
                  required
                  value={newRec.title}
                  onChange={(e) => setNewRec({ ...newRec, title: e.target.value })}
                  placeholder="请输入单据标题"
                  className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 outline-none focus:border-cyan-500 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block font-medium text-slate-600 dark:text-slate-300">
                    状态
                  </label>
                  <select
                    value={newRec.status}
                    onChange={(e) => setNewRec({ ...newRec, status: e.target.value })}
                    className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 outline-none focus:border-cyan-500 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                  >
                    {STATUS_OPTIONS.map((st) => (
                      <option key={st} value={st}>
                        {st}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block font-medium text-slate-600 dark:text-slate-300">
                    优先级
                  </label>
                  <select
                    value={newRec.priority}
                    onChange={(e) =>
                      setNewRec({ ...newRec, priority: e.target.value as SystemRecord['priority'] })
                    }
                    className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 outline-none focus:border-cyan-500 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                  >
                    <option value="low">低</option>
                    <option value="normal">正常</option>
                    <option value="high">高</option>
                    <option value="critical">紧急</option>
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="mb-1 block font-medium text-slate-600 dark:text-slate-300">
                    数量
                  </label>
                  <input
                    type="number"
                    value={newRec.quantity}
                    onChange={(e) => setNewRec({ ...newRec, quantity: e.target.value })}
                    placeholder="0"
                    className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono outline-none focus:border-cyan-500 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-medium text-slate-600 dark:text-slate-300">
                    单位
                  </label>
                  <input
                    value={newRec.unit}
                    onChange={(e) => setNewRec({ ...newRec, unit: e.target.value })}
                    placeholder="件"
                    className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 outline-none focus:border-cyan-500 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-medium text-slate-600 dark:text-slate-300">
                    责任人
                  </label>
                  <input
                    value={newRec.owner}
                    onChange={(e) => setNewRec({ ...newRec, owner: e.target.value })}
                    className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 outline-none focus:border-cyan-500 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                  />
                </div>
              </div>
              <div>
                <label className="mb-1 block font-medium text-slate-600 dark:text-slate-300">
                  关联批次号（可选）
                </label>
                <input
                  value={newRec.batchNo}
                  onChange={(e) => setNewRec({ ...newRec, batchNo: e.target.value })}
                  placeholder="输入批次号"
                  className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono outline-none focus:border-cyan-500 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowCreateModal(false)}
                className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-medium text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                取消
              </button>
              <button
                type="submit"
                disabled={creating}
                className="inline-flex items-center gap-1.5 rounded-lg bg-cyan-600 px-4 py-2 text-xs font-semibold text-white hover:bg-cyan-500 disabled:opacity-60"
              >
                {creating && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                创建单据
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
