import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  AlertCircle,
  ArrowRight,
  Bot,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  FastForward,
  KeyRound,
  Layers,
  Loader2,
  Play,
  Plus,
  Power,
  Search,
  Send,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import {
  SYSTEM_GROUPS,
  SYSTEM_MAP,
  type AiActionCard,
  type AiMessage,
  type SystemCode,
  type SystemRecord,
} from '@omnifactory/shared';
import { api } from '../api/client';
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
  const upperCode = (rawCode?.toUpperCase() || 'MES') as SystemCode;
  const sysDef = SYSTEM_MAP[upperCode];

  const { activeSystems, toggleSystem, saving, dataVersion, bumpDataVersion } = usePlatform();
  const isEnabled = activeSystems.includes(upperCode);

  const [records, setRecords] = useState<SystemRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [activeStepFilter, setActiveStepFilter] = useState<number | null>(null);

  const [selectedRecord, setSelectedRecord] = useState<SystemRecord | null>(null);
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [creating, setCreating] = useState(false);
  const [newRec, setNewRec] = useState({
    recordNo: '',
    title: '',
    status: 'IN_PROGRESS',
    priority: 'normal' as SystemRecord['priority'],
    owner: '张工',
    quantity: '',
    unit: '台',
    batchNo: '',
  });

  // Embedded System AI Copilot state
  const [aiMessages, setAiMessages] = useState<AiMessage[]>([]);
  const [aiPrompt, setAiPrompt] = useState('');
  const [aiBusy, setAiBusy] = useState(false);
  const [expandedSteps, setExpandedSteps] = useState<Record<string, boolean>>({});
  const [executingCardId, setExecutingCardId] = useState<string | null>(null);

  const loadRecords = useCallback(async () => {
    if (!sysDef) return;
    setLoading(true);
    setError(null);
    try {
      const list = await api.getSystemRecords(upperCode);
      setRecords(list);
    } catch (err) {
      setError(err instanceof Error ? err.message : '加载单据失败');
    } finally {
      setLoading(false);
    }
  }, [upperCode, sysDef]);

  useEffect(() => {
    setActiveStepFilter(null);
    setSelectedRecord(null);
    setAiMessages([]);
    void loadRecords();
  }, [loadRecords, dataVersion]);

  const filteredRecords = useMemo(() => {
    const q = search.trim().toLowerCase();
    return records.filter((r) => {
      if (activeStepFilter !== null && r.stepIndex !== activeStepFilter) return false;
      if (statusFilter && r.status !== statusFilter) return false;
      if (q) {
        const hay = `${r.recordNo} ${r.title} ${r.owner} ${r.batchNo ?? ''} ${r.status}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [records, activeStepFilter, statusFilter, search]);

  const uniqueStatuses = useMemo(() => {
    return Array.from(new Set(records.map((r) => r.status))).sort();
  }, [records]);

  if (!sysDef) {
    return (
      <div className="p-8 text-center">
        <h2 className="text-xl font-bold text-slate-900 dark:text-slate-100">未知系统编码: {rawCode}</h2>
        <Link to="/" className="mt-4 inline-flex items-center gap-1 text-sm text-cyan-600 hover:underline">
          返回控制塔首页
        </Link>
      </div>
    );
  }

  const groupMeta = SYSTEM_GROUPS[sysDef.group];

  const handleAdvance = async (rec: SystemRecord) => {
    try {
      const updated = await api.advanceSystemRecord(upperCode, rec.id);
      setRecords((prev) => prev.map((r) => (r.id === updated.id ? updated : r)));
      if (selectedRecord?.id === updated.id) setSelectedRecord(updated);
      bumpDataVersion();
    } catch (err) {
      setError(err instanceof Error ? err.message : '推进工序失败');
    }
  };

  const handleStatusChange = async (rec: SystemRecord, nextStatus: string) => {
    try {
      const updated = await api.updateSystemRecord(upperCode, rec.id, { status: nextStatus });
      setRecords((prev) => prev.map((r) => (r.id === updated.id ? updated : r)));
      if (selectedRecord?.id === updated.id) setSelectedRecord(updated);
      bumpDataVersion();
    } catch (err) {
      setError(err instanceof Error ? err.message : '更新状态失败');
    }
  };

  const handleDelete = async (rec: SystemRecord) => {
    if (!window.confirm(`确定删除单据 ${rec.recordNo} 吗？`)) return;
    try {
      await api.deleteSystemRecord(upperCode, rec.id);
      setRecords((prev) => prev.filter((r) => r.id !== rec.id));
      if (selectedRecord?.id === rec.id) setSelectedRecord(null);
      bumpDataVersion();
    } catch (err) {
      setError(err instanceof Error ? err.message : '删除单据失败');
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newRec.title.trim()) return;
    setCreating(true);
    try {
      const created = await api.createSystemRecord(upperCode, {
        recordNo: newRec.recordNo.trim() || `${upperCode}-${Date.now().toString().slice(-4)}`,
        title: newRec.title.trim(),
        status: newRec.status,
        stepIndex: 0,
        priority: newRec.priority,
        owner: newRec.owner.trim() || '系统管理员',
        quantity: newRec.quantity ? Number(newRec.quantity) : undefined,
        unit: newRec.unit || undefined,
        batchNo: newRec.batchNo.trim() || undefined,
        payload: { createdFrom: 'workbench' },
      });
      setRecords((prev) => [created, ...prev]);
      setShowCreateModal(false);
      setNewRec({
        recordNo: '',
        title: '',
        status: 'IN_PROGRESS',
        priority: 'normal',
        owner: '张工',
        quantity: '',
        unit: '台',
        batchNo: '',
      });
      bumpDataVersion();
    } catch (err) {
      setError(err instanceof Error ? err.message : '创建单据失败');
    } finally {
      setCreating(false);
    }
  };

  const handleAskCopilot = async (promptText: string, skillId?: string) => {
    const trimmed = promptText.trim();
    if (!trimmed || aiBusy) return;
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

  const handleExecuteCard = async (msgId: string, card: AiActionCard) => {
    setExecutingCardId(card.id);
    try {
      const res = await api.executeAiAction(card);
      setAiMessages((prev) =>
        prev.map((m) =>
          m.id === msgId
            ? {
                ...m,
                actionCards: m.actionCards?.map((c) =>
                  c.id === card.id
                    ? { ...c, executed: true, executionResult: res.result }
                    : c,
                ),
              }
            : m,
        ),
      );
      await loadRecords();
      bumpDataVersion();
    } catch (err) {
      setError(err instanceof Error ? err.message : '执行 AI 动作失败');
    } finally {
      setExecutingCardId(null);
    }
  };

  return (
    <div className="space-y-5 of-fade-in">
      {/* Disabled Banner */}
      {!isEnabled && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3">
          <div className="flex items-center gap-2.5 text-sm text-amber-800 dark:text-amber-200">
            <AlertCircle className="h-4 w-4 shrink-0 text-amber-500" />
            <span>
              <strong>{sysDef.code}</strong> 当前未在租户组合中启用，您正在预览其业务蓝图与演示数据。启用后将自动接入 AI 工具链与集成拓扑。
            </span>
          </div>
          <button
            type="button"
            disabled={saving}
            onClick={() => void toggleSystem(upperCode)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-amber-600 disabled:opacity-60"
          >
            <Power className="h-3.5 w-3.5" />
            启用此系统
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
            <button
              type="button"
              onClick={() => setShowCreateModal(true)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-cyan-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-cyan-500 shadow-sm"
            >
              <Plus className="h-4 w-4" />
              新建单据
            </button>
          </div>
        </div>
      </div>

      {/* Interactive 5-Step Business Process Bar */}
      <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
        <div className="mb-2.5 flex items-center justify-between">
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-300">
            <Layers className="h-4 w-4 text-cyan-500" />
            端到端业务流程阶段（点击可按阶段筛选单据）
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
                  <span className="font-mono text-[10px] font-bold text-slate-400">STEP 0{idx + 1}</span>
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

      {/* Domain Specific Charts */}
      <SystemSpecificWidgets code={upperCode} records={records} />

      {/* Main Split: Operational Records Table + Embedded System AI Copilot */}
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-[1fr_370px]">
        {/* Records Table */}
        <div className="rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900 overflow-hidden flex flex-col">
          <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-slate-200 px-4 py-3 dark:border-slate-800">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              实时业务单据台账
              <span className="ml-2 font-mono text-xs font-normal text-slate-500">
                ({filteredRecords.length}/{records.length})
              </span>
            </h2>

            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="搜索单号、标题、批次..."
                  className="w-48 rounded-lg border border-slate-200 bg-slate-50 py-1.5 pl-8 pr-2.5 text-xs text-slate-900 outline-none focus:border-cyan-500 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                />
              </div>
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-800 outline-none focus:border-cyan-500 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              >
                <option value="">全部状态</option>
                {uniqueStatuses.map((st) => (
                  <option key={st} value={st}>
                    {st}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {error && (
            <div className="mx-4 mt-3 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
              {error}
            </div>
          )}

          {loading ? (
            <div className="flex items-center justify-center py-16 text-slate-500">
              <Loader2 className="h-6 w-6 animate-spin text-cyan-500" />
            </div>
          ) : filteredRecords.length === 0 ? (
            <div className="py-14 text-center text-xs text-slate-400">
              当前筛选条件下暂无单据，可点击右上角「新建单据」。
            </div>
          ) : (
            <div className="overflow-x-auto">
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
                  {filteredRecords.map((rec) => {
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
                          {rec.batchNo && (
                            <div className="text-[10px] font-normal text-slate-400">{rec.batchNo}</div>
                          )}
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
                        <td className="px-4 py-3 whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                          <select
                            value={rec.status}
                            onChange={(e) => void handleStatusChange(rec, e.target.value)}
                            className={`rounded-md px-2 py-0.5 font-mono text-[10px] font-semibold outline-none cursor-pointer ${getStatusBadgeClass(rec.status)}`}
                          >
                            {Array.from(new Set([rec.status, ...STATUS_OPTIONS])).map((st) => (
                              <option key={st} value={st} className="bg-white text-slate-900 dark:bg-slate-900 dark:text-slate-100">
                                {st}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td className={`px-4 py-3 whitespace-nowrap ${pr.cls}`}>{pr.label}</td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300 whitespace-nowrap">
                          {rec.quantity !== undefined ? `${rec.quantity}${rec.unit ?? ''}` : '—'}
                        </td>
                        <td className="px-4 py-3 text-right whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                          <div className="inline-flex items-center gap-1.5">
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
                            <button
                              type="button"
                              onClick={() => void handleDelete(rec)}
                              title="删除单据"
                              className="rounded-md p-1 text-slate-400 hover:bg-rose-500/10 hover:text-rose-500"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Embedded System AI Copilot Panel */}
        <div className="flex flex-col rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900 overflow-hidden h-[580px]">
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
                  基于当前单据实时推理与受控执行
                </p>
              </div>
            </div>
            <Sparkles className="h-4 w-4 text-cyan-500" />
          </div>

          {/* 3 One-Click AI Skills */}
          <div className="border-b border-slate-200 bg-slate-50/70 p-3 space-y-1.5 dark:border-slate-800 dark:bg-slate-950/50">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              快捷 AI 技能 ({sysDef.aiSkills.length})
            </div>
            {sysDef.aiSkills.map((skill) => (
              <button
                key={skill.id}
                type="button"
                disabled={aiBusy}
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

          {/* Messages */}
          <div className="flex-1 overflow-y-auto p-3 space-y-3">
            {aiMessages.length === 0 ? (
              <div className="flex h-full flex-col items-center justify-center text-center text-xs text-slate-400 px-4">
                <Bot className="mb-2 h-8 w-8 text-slate-300 dark:text-slate-700" />
                <p>点击上方任意 AI 技能，或输入问题诊断 {sysDef.code} 当前实时业务单据。</p>
              </div>
            ) : (
              aiMessages.map((msg) => (
                <div
                  key={msg.id}
                  className={`rounded-xl p-3 text-xs ${
                    msg.role === 'user'
                      ? 'ml-6 bg-cyan-600 text-white'
                      : 'mr-2 border border-slate-200 bg-slate-50 text-slate-800 dark:border-slate-800 dark:bg-slate-950/70 dark:text-slate-200'
                  }`}
                >
                  <div className="whitespace-pre-wrap leading-relaxed">{msg.content}</div>

                  {/* Reasoning Steps */}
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

                  {/* Executable Action Cards */}
                  {msg.actionCards && msg.actionCards.length > 0 && (
                    <div className="mt-2.5 space-y-1.5">
                      {msg.actionCards.map((card) => (
                        <div
                          key={card.id}
                          className="rounded-lg border border-cyan-500/30 bg-white p-2.5 dark:bg-slate-900"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="text-[11px] font-semibold text-slate-900 dark:text-slate-100">
                              {card.title}
                            </div>
                            <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[9px] text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                              {card.targetSystem}
                            </span>
                          </div>
                          <p className="mt-0.5 text-[10px] text-slate-500 dark:text-slate-400">
                            {card.description}
                          </p>
                          {card.executed ? (
                            <div className="mt-2 flex items-center gap-1 text-[10px] font-semibold text-emerald-600 dark:text-emerald-400">
                              <CheckCircle2 className="h-3.5 w-3.5" />
                              {card.executionResult ?? '已执行并刷新数据'}
                            </div>
                          ) : (
                            <button
                              type="button"
                              disabled={executingCardId === card.id}
                              onClick={() => void handleExecuteCard(msg.id, card)}
                              className="mt-2 inline-flex items-center gap-1 rounded bg-cyan-600 px-2.5 py-1 text-[10px] font-semibold text-white hover:bg-cyan-500 disabled:opacity-60"
                            >
                              {executingCardId === card.id && (
                                <Loader2 className="h-3 w-3 animate-spin" />
                              )}
                              批准执行
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ))
            )}
            {aiBusy && (
              <div className="flex items-center gap-2 text-xs text-slate-400">
                <Loader2 className="h-3.5 w-3.5 animate-spin text-cyan-500" />
                正在检索实时单据与规则…
              </div>
            )}
          </div>

          {/* Input */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleAskCopilot(aiPrompt);
            }}
            className="flex items-center gap-2 border-t border-slate-200 p-3 dark:border-slate-800"
          >
            <input
              value={aiPrompt}
              onChange={(e) => setAiPrompt(e.target.value)}
              placeholder={`向 ${sysDef.code} 助手提问...`}
              className="flex-1 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs outline-none focus:border-cyan-500 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
            />
            <button
              type="submit"
              disabled={aiBusy || !aiPrompt.trim()}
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
                <button
                  type="button"
                  onClick={() => void handleAdvance(selectedRecord)}
                  disabled={selectedRecord.stepIndex >= sysDef.workflowSteps.length - 1}
                  className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg bg-cyan-600 px-3 py-2 font-semibold text-white hover:bg-cyan-500 disabled:opacity-40"
                >
                  <FastForward className="h-3.5 w-3.5" />
                  推进工序
                </button>
                <button
                  type="button"
                  onClick={() => void handleDelete(selectedRecord)}
                  className="rounded-lg border border-rose-500/30 px-3 py-2 font-semibold text-rose-600 hover:bg-rose-500/10 dark:text-rose-400"
                >
                  删除
                </button>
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
                  placeholder={`${sysDef.code}-2026-099`}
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
                  placeholder="例如：WO-75 B版控制器补单测试"
                  className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 outline-none focus:border-cyan-500 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block font-medium text-slate-600 dark:text-slate-300">状态</label>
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
                  <label className="mb-1 block font-medium text-slate-600 dark:text-slate-300">优先级</label>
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
                  <label className="mb-1 block font-medium text-slate-600 dark:text-slate-300">数量</label>
                  <input
                    type="number"
                    value={newRec.quantity}
                    onChange={(e) => setNewRec({ ...newRec, quantity: e.target.value })}
                    placeholder="10"
                    className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono outline-none focus:border-cyan-500 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-medium text-slate-600 dark:text-slate-300">单位</label>
                  <input
                    value={newRec.unit}
                    onChange={(e) => setNewRec({ ...newRec, unit: e.target.value })}
                    className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 outline-none focus:border-cyan-500 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-medium text-slate-600 dark:text-slate-300">责任人</label>
                  <input
                    value={newRec.owner}
                    onChange={(e) => setNewRec({ ...newRec, owner: e.target.value })}
                    className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 outline-none focus:border-cyan-500 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                  />
                </div>
              </div>
              <div>
                <label className="mb-1 block font-medium text-slate-600 dark:text-slate-300">关联批次号（可选）</label>
                <input
                  value={newRec.batchNo}
                  onChange={(e) => setNewRec({ ...newRec, batchNo: e.target.value })}
                  placeholder="RM-CTRL-202604A"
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
