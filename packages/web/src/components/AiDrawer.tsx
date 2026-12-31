import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bot,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Cpu,
  KeyRound,
  Loader2,
  Play,
  Send,
  Settings,
  ShieldAlert,
  Sparkles,
  Trash2,
  Wrench,
  X,
  XCircle,
} from 'lucide-react';
import {
  SYSTEM_MAP,
  type ActionProposal,
  type AiMessage,
  type SystemCode,
} from '@omnifactory/shared';
import { api, ApiError, type AiSettingsState } from '../api/client';
import { usePlatform } from '../context/PlatformContext';

const DEMO_FLAGSHIP_PROMPTS: { label: string; prompt: string }[] = [
  {
    label: '100台设备月底交付分析',
    prompt:
      '客户订单要 100 台设备月底交付，请综合当前启用的系统分析现货、在制、供应链瓶颈与建议动作。',
  },
  {
    label: 'ECN B版变更影响',
    prompt: '分析工程变更从 A 版升级到 B 版的变更影响范围，区分已完工库存、待检批次和在制工单。',
  },
  {
    label: 'RM-CTRL-202604A 批次追溯',
    prompt:
      '对原材料批次 RM-CTRL-202604A 执行正反向质量追溯，列出受影响的工单、序列号、发运单和处置建议。',
  },
  {
    label: 'CNC-04过热与排程瓶颈',
    prompt: '检查 CNC-04 主轴温升告警和 APS 有限产能瓶颈负载，给出维护与重排方案。',
  },
  {
    label: '丢失回执对账',
    prompt:
      '检查当前存在 DELIVERED_ACK_LOST 或 FAILED 状态的跨系统事件，说明防重复扣账恢复策略并生成对账动作。',
  },
];

const PROD_PROMPTS: { label: string; prompt: string }[] = [
  {
    label: '在制工单交付风险',
    prompt: '基于当前实时数据，分析存在交期风险的订单、现货库存、待检批次与供应链延期项。',
  },
  {
    label: '工程变更影响评估',
    prompt: '检索当前已发布的工程变更（ECN）与对应 BOM 版本，评估受影响的工单和库存。',
  },
  {
    label: '产能瓶颈与设备告警',
    prompt: '检查当前设备告警点位、维修工单与排程资源负载，给出瓶颈缓解建议。',
  },
  {
    label: '异常事件与对账检查',
    prompt: '核查当前处于待对账、重试或失败状态的跨系统集成事件，并生成恢复建议。',
  },
  {
    label: '系统组合与边界咨询',
    prompt: '基于当前已启用的系统组合，评估 SOT 主源边界、依赖风险和兜底关系。',
  },
];

const RISK_STYLES: Record<ActionProposal['riskLevel'], { label: string; cls: string }> = {
  low: {
    label: '低风险',
    cls: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400',
  },
  medium: {
    label: '中风险',
    cls: 'border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-400',
  },
  high: {
    label: '高风险',
    cls: 'border-rose-500/30 bg-rose-500/10 text-rose-600 dark:text-rose-400',
  },
};

const PROPOSAL_STATUS_META: Record<ActionProposal['status'], { label: string; cls: string }> = {
  PENDING_APPROVAL: {
    label: '待审批',
    cls: 'border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-400',
  },
  APPROVED: {
    label: '已批准待执行',
    cls: 'border-sky-500/30 bg-sky-500/10 text-sky-600 dark:text-cyan-400',
  },
  EXECUTING: {
    label: '执行中',
    cls: 'border-sky-500/30 bg-sky-500/10 text-sky-600 dark:text-cyan-400',
  },
  EXECUTED: {
    label: '已执行',
    cls: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400',
  },
  REJECTED: {
    label: '已驳回',
    cls: 'border-rose-500/30 bg-rose-500/10 text-rose-600 dark:text-rose-400',
  },
  FAILED: {
    label: '执行失败',
    cls: 'border-rose-500/30 bg-rose-500/10 text-rose-600 dark:text-rose-400',
  },
  EXPIRED: {
    label: '已过期',
    cls: 'border-[var(--of-border-strong)] bg-[var(--of-bg-subtle)] text-[var(--of-text-dim)]',
  },
};

function renderInline(text: string) {
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  return parts.map((part, idx) => {
    if (part.startsWith('**') && part.endsWith('**')) {
      return (
        <strong key={idx} className="font-semibold text-[var(--of-text)]">
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith('`') && part.endsWith('`')) {
      return (
        <code
          key={idx}
          className="rounded border border-[var(--of-border)] bg-[var(--of-bg-subtle)] px-1 py-0.5 font-mono text-[11px] text-sky-700 dark:text-cyan-300"
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    return <span key={idx}>{part}</span>;
  });
}

function renderFormattedText(content: string) {
  const lines = content.split('\n');
  return (
    <div className="space-y-1.5 text-[13px] leading-relaxed">
      {lines.map((line, i) => {
        const trimmed = line.trim();
        if (!trimmed) return <div key={i} className="h-1" />;
        if (trimmed.startsWith('### ')) {
          return (
            <div key={i} className="pt-1 font-semibold text-[var(--of-text)]">
              {renderInline(trimmed.slice(4))}
            </div>
          );
        }
        if (trimmed.startsWith('## ')) {
          return (
            <div key={i} className="pt-1.5 text-sm font-semibold text-[var(--of-text)]">
              {renderInline(trimmed.slice(3))}
            </div>
          );
        }
        if (trimmed.startsWith('- ') || trimmed.startsWith('* ')) {
          return (
            <div key={i} className="flex items-start gap-2 pl-1">
              <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-cyan-500/70" />
              <span className="min-w-0 flex-1">{renderInline(trimmed.slice(2))}</span>
            </div>
          );
        }
        return <div key={i}>{renderInline(line)}</div>;
      })}
    </div>
  );
}

export function AiDrawer() {
  const {
    user,
    appMode,
    featureFlags,
    hasPermission,
    activeSystems,
    aiDrawerOpen,
    setAiDrawerOpen,
    aiDrawerPrompt,
    clearAiDrawerPrompt,
    focusedAiSystem,
    bumpDataVersion,
  } = usePlatform();

  const [messages, setMessages] = useState<AiMessage[]>([]);
  const [proposalMap, setProposalMap] = useState<Record<string, ActionProposal>>({});
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [openReasoning, setOpenReasoning] = useState<Record<string, boolean>>({});
  const [busyProposal, setBusyProposal] = useState<Record<string, boolean>>({});
  const [proposalFeedback, setProposalFeedback] = useState<
    Record<string, { ok: boolean; text: string }>
  >({});
  const [rejectDraftId, setRejectDraftId] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState('');

  const [settingsOpen, setSettingsOpen] = useState(false);
  const [aiSettings, setAiSettings] = useState<AiSettingsState>({
    provider: 'builtin',
    baseUrl: '',
    model: '',
    hasApiKey: false,
  });
  const [apiKeyInput, setApiKeyInput] = useState(''); // ALWAYS starts empty — never echoes masked key!
  const [savingSettings, setSavingSettings] = useState(false);
  const [settingsMsg, setSettingsMsg] = useState<string | null>(null);

  const bottomRef = useRef<HTMLDivElement | null>(null);
  const sessionId = 'global';

  const quickPrompts = useMemo(
    () => (appMode === 'demo' ? DEMO_FLAGSHIP_PROMPTS : PROD_PROMPTS),
    [appMode],
  );
  const canConfigureAi = hasPermission('ai:settings');
  const byokFeatureEnabled = Boolean(featureFlags.FEATURE_BYOK_ENABLED);

  const syncProposals = useCallback((list: ActionProposal[]) => {
    setProposalMap((prev) => {
      const next = { ...prev };
      for (const p of list) {
        next[p.id] = p;
      }
      return next;
    });
  }, []);

  const loadHistory = useCallback(async () => {
    setLoadingHistory(true);
    try {
      const [hist, proposals, settings] = await Promise.all([
        api.getAiHistory(sessionId),
        api.getAiProposals().catch(() => [] as ActionProposal[]),
        api.getAiSettings().catch(() => null),
      ]);
      setMessages(hist);
      syncProposals(proposals);
      if (settings) {
        setAiSettings({
          provider: settings.provider || 'builtin',
          baseUrl: settings.baseUrl || '',
          model: settings.model || '',
          hasApiKey: Boolean(settings.hasApiKey ?? settings.configured),
          configured: Boolean(settings.configured ?? settings.hasApiKey),
          byokEnabled: settings.byokEnabled,
          source: settings.source,
        });
      }
    } catch {
      // keep drawer usable
    } finally {
      setLoadingHistory(false);
    }
  }, [syncProposals]);

  useEffect(() => {
    if (aiDrawerOpen) {
      setApiKeyInput('');
      void loadHistory();
    }
  }, [aiDrawerOpen, loadHistory]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, sending]);

  const sendMessage = useCallback(
    async (text: string, focus?: SystemCode) => {
      const trimmed = text.trim();
      if (!trimmed || sending) return;
      setSending(true);
      setInput('');

      const tempUser: AiMessage = {
        id: `temp-${Date.now()}`,
        sessionId,
        role: 'user',
        content: trimmed,
        mode: 'builtin_live_data',
        activeSystems: [...activeSystems],
        focusedSystem: focus,
        createdAt: new Date().toISOString(),
      };
      setMessages((prev) => [...prev, tempUser]);

      try {
        const reply = await api.aiChat({
          message: trimmed,
          sessionId,
          focusedSystem: focus,
        });
        setMessages((prev) => [...prev, reply]);
        if (reply.proposals && reply.proposals.length > 0) {
          syncProposals(reply.proposals);
        }
        if (reply.reasoningSteps && reply.reasoningSteps.length > 0) {
          setOpenReasoning((prev) => ({ ...prev, [reply.id]: true }));
        }
      } catch (err) {
        const reqSuffix =
          err instanceof ApiError && err.requestId ? ` (Request ID: ${err.requestId})` : '';
        setMessages((prev) => [
          ...prev,
          {
            id: `err-${Date.now()}`,
            sessionId,
            role: 'assistant',
            content: `调用 AI 协同引擎失败：${err instanceof Error ? err.message : '未知错误'}${reqSuffix}`,
            mode: 'builtin_live_data',
            activeSystems: [...activeSystems],
            createdAt: new Date().toISOString(),
          },
        ]);
      } finally {
        setSending(false);
      }
    },
    [activeSystems, sending, syncProposals],
  );

  useEffect(() => {
    if (aiDrawerOpen && aiDrawerPrompt) {
      const prompt = aiDrawerPrompt;
      const focus = focusedAiSystem;
      clearAiDrawerPrompt();
      void sendMessage(prompt, focus);
    }
  }, [aiDrawerOpen, aiDrawerPrompt, focusedAiSystem, clearAiDrawerPrompt, sendMessage]);

  const handleClear = async () => {
    try {
      await api.clearAiHistory(sessionId);
      setMessages([]);
      setProposalFeedback({});
    } catch {
      // ignore
    }
  };

  const handleApprove = async (cardId: string) => {
    setBusyProposal((prev) => ({ ...prev, [cardId]: true }));
    try {
      const updated = await api.approveProposal(cardId);
      syncProposals([updated]);
      setProposalFeedback((prev) => ({
        ...prev,
        [cardId]: { ok: true, text: '提案已批准，可点击“执行”落库' },
      }));
    } catch (err) {
      const reqId = err instanceof ApiError && err.requestId ? ` [${err.requestId}]` : '';
      setProposalFeedback((prev) => ({
        ...prev,
        [cardId]: {
          ok: false,
          text: `${err instanceof Error ? err.message : '批准失败'}${reqId}`,
        },
      }));
    } finally {
      setBusyProposal((prev) => ({ ...prev, [cardId]: false }));
    }
  };

  const handleReject = async (cardId: string) => {
    setBusyProposal((prev) => ({ ...prev, [cardId]: true }));
    try {
      const updated = await api.rejectProposal(cardId, rejectReason.trim() || '人工驳回');
      syncProposals([updated]);
      setRejectDraftId(null);
      setRejectReason('');
      setProposalFeedback((prev) => ({
        ...prev,
        [cardId]: { ok: true, text: '提案已驳回并记录审计日志' },
      }));
    } catch (err) {
      const reqId = err instanceof ApiError && err.requestId ? ` [${err.requestId}]` : '';
      setProposalFeedback((prev) => ({
        ...prev,
        [cardId]: {
          ok: false,
          text: `${err instanceof Error ? err.message : '驳回失败'}${reqId}`,
        },
      }));
    } finally {
      setBusyProposal((prev) => ({ ...prev, [cardId]: false }));
    }
  };

  const handleExecute = async (cardId: string) => {
    setBusyProposal((prev) => ({ ...prev, [cardId]: true }));
    try {
      const res = await api.executeProposal(cardId);
      if (res.proposal) syncProposals([res.proposal]);
      setProposalFeedback((prev) => ({
        ...prev,
        [cardId]: {
          ok: res.success,
          text: res.result + (res.event ? `（事件 ${res.event.eventId}）` : ''),
        },
      }));
      if (res.success) {
        bumpDataVersion();
      }
    } catch (err) {
      const reqId = err instanceof ApiError && err.requestId ? ` [${err.requestId}]` : '';
      setProposalFeedback((prev) => ({
        ...prev,
        [cardId]: {
          ok: false,
          text: `${err instanceof Error ? err.message : '执行失败'}${reqId}`,
        },
      }));
    } finally {
      setBusyProposal((prev) => ({ ...prev, [cardId]: false }));
    }
  };

  const handleSaveSettings = async () => {
    setSavingSettings(true);
    setSettingsMsg(null);
    try {
      const saved = await api.updateAiSettings({
        provider: aiSettings.provider,
        baseUrl: aiSettings.baseUrl?.trim() || undefined,
        model: aiSettings.model?.trim() || undefined,
        apiKey: apiKeyInput.trim() ? apiKeyInput.trim() : undefined,
      });
      setAiSettings({
        provider: saved.provider,
        baseUrl: saved.baseUrl || '',
        model: saved.model || '',
        hasApiKey: Boolean(saved.hasApiKey ?? saved.configured),
        configured: Boolean(saved.configured ?? saved.hasApiKey),
      });
      setApiKeyInput('');
      setSettingsMsg('模型配置已安全保存');
      setTimeout(() => setSettingsMsg(null), 2500);
    } catch (err) {
      setSettingsMsg(`保存失败：${err instanceof Error ? err.message : '未知错误'}`);
    } finally {
      setSavingSettings(false);
    }
  };

  if (!aiDrawerOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <div
        className="fixed inset-0 bg-black/55 backdrop-blur-[1px]"
        onClick={() => setAiDrawerOpen(false)}
      />

      <section className="of-drawer-enter relative z-10 flex h-full w-full max-w-xl flex-col border-l border-[var(--of-border-strong)] bg-[var(--of-surface)] shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[var(--of-border)] px-4 py-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-cyan-500/40 bg-cyan-500/15 text-sky-600 dark:text-cyan-400">
              <Sparkles className="h-4 w-4" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-semibold">OmniFactory AI 跨系统助手</h2>
                <span className="rounded border border-emerald-500/30 bg-emerald-500/10 px-1.5 py-0.5 font-mono text-[10px] font-medium text-emerald-600 dark:text-emerald-400">
                  {aiSettings.provider === 'openai_compatible' ? 'BYOK 网关' : 'LIVE-DB 引擎'}
                </span>
              </div>
              <p className="text-[11px] text-[var(--of-text-dim)]">
                服务端提案审批制 · 工具严格跟随已启用系统作用域
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1">
            {canConfigureAi && (
              <button
                type="button"
                onClick={() => setSettingsOpen((v) => !v)}
                className={`rounded-md p-1.5 transition-colors ${
                  settingsOpen
                    ? 'bg-[var(--of-accent-soft)] text-sky-600 dark:text-cyan-400'
                    : 'text-[var(--of-text-dim)] hover:bg-[var(--of-surface-elevated)] hover:text-[var(--of-text)]'
                }`}
                title="模型与 BYOK 网关设置"
              >
                <Settings className="h-4 w-4" />
              </button>
            )}
            <button
              type="button"
              onClick={() => void handleClear()}
              className="rounded-md p-1.5 text-[var(--of-text-dim)] hover:bg-[var(--of-surface-elevated)] hover:text-rose-500"
              title="清空我的对话记录"
            >
              <Trash2 className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => setAiDrawerOpen(false)}
              className="rounded-md p-1.5 text-[var(--of-text-dim)] hover:bg-[var(--of-surface-elevated)] hover:text-[var(--of-text)]"
              title="关闭"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Active system scope bar */}
        <div className="border-b border-[var(--of-border)] bg-[var(--of-bg-subtle)] px-4 py-2">
          <div className="mb-1.5 flex items-center justify-between text-[11px]">
            <span className="flex items-center gap-1.5 font-medium text-[var(--of-text-muted)]">
              <Wrench className="h-3 w-3 text-cyan-500" />
              当前 AI 工具作用域（{activeSystems.length}/16 套系统实时挂载）
            </span>
            {focusedAiSystem && (
              <span className="font-mono text-[10px] text-sky-600 dark:text-cyan-400">
                焦点: {focusedAiSystem}
              </span>
            )}
          </div>
          <div className="flex flex-wrap gap-1">
            {activeSystems.length === 0 ? (
              <span className="text-[11px] text-amber-500">
                当前未启用业务系统，仅可咨询架构治理
              </span>
            ) : (
              activeSystems.map((code) => {
                const def = SYSTEM_MAP[code];
                return (
                  <span
                    key={code}
                    className="rounded border px-1.5 py-0.5 font-mono text-[10px] font-medium"
                    style={{
                      borderColor: `${def?.color || '#06b6d4'}55`,
                      backgroundColor: `${def?.color || '#06b6d4'}18`,
                      color: def?.color || '#06b6d4',
                    }}
                  >
                    {code}
                  </span>
                );
              })
            )}
          </div>
        </div>

        {/* Inline BYOK LLM Settings Panel */}
        {settingsOpen && canConfigureAi && (
          <div className="border-b border-[var(--of-border-strong)] bg-[var(--of-surface-elevated)] p-4">
            <div className="mb-3 flex items-center justify-between">
              <span className="flex items-center gap-1.5 text-xs font-semibold">
                <KeyRound className="h-3.5 w-3.5 text-cyan-500" />
                LLM 网关配置（BYOK）
              </span>
              <span
                className={`rounded border px-1.5 py-0.5 text-[10px] font-medium ${
                  aiSettings.hasApiKey
                    ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                    : 'border-[var(--of-border-strong)] bg-[var(--of-surface)] text-[var(--of-text-dim)]'
                }`}
              >
                密钥状态：{aiSettings.hasApiKey ? '已配置' : '未配置'}
              </span>
            </div>

            {!byokFeatureEnabled && (
              <div className="mb-3 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-700 dark:text-amber-300">
                当前未开启 <code className="font-mono">FEATURE_BYOK_ENABLED</code>{' '}
                功能开关，系统将安全降级至内置实时数据推理引擎。
              </div>
            )}

            <div className="mb-3 grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setAiSettings((s) => ({ ...s, provider: 'builtin' }))}
                className={`rounded-lg border px-2.5 py-2 text-left text-xs transition-colors ${
                  aiSettings.provider === 'builtin'
                    ? 'border-[var(--of-accent-border)] bg-[var(--of-accent-soft)] text-sky-700 dark:text-cyan-300'
                    : 'border-[var(--of-border)] bg-[var(--of-surface)] text-[var(--of-text-muted)]'
                }`}
              >
                <div className="font-semibold">内置实时数据引擎</div>
                <div className="text-[10px] opacity-80">零外发 · 直连 SQLite</div>
              </button>
              <button
                type="button"
                disabled={!byokFeatureEnabled}
                onClick={() => setAiSettings((s) => ({ ...s, provider: 'openai_compatible' }))}
                className={`rounded-lg border px-2.5 py-2 text-left text-xs transition-colors disabled:opacity-50 ${
                  aiSettings.provider === 'openai_compatible'
                    ? 'border-[var(--of-accent-border)] bg-[var(--of-accent-soft)] text-sky-700 dark:text-cyan-300'
                    : 'border-[var(--of-border)] bg-[var(--of-surface)] text-[var(--of-text-muted)]'
                }`}
              >
                <div className="font-semibold">OpenAI 兼容 API</div>
                <div className="text-[10px] opacity-80">HTTPS + 白名单防护</div>
              </button>
            </div>

            {aiSettings.provider === 'openai_compatible' && (
              <div className="space-y-2 text-xs">
                <div>
                  <label className="mb-1 block text-[11px] text-[var(--of-text-dim)]">
                    Base URL（仅限 HTTPS 与允许域名）
                  </label>
                  <input
                    value={aiSettings.baseUrl ?? ''}
                    onChange={(e) => setAiSettings((s) => ({ ...s, baseUrl: e.target.value }))}
                    placeholder="https://api.openai.com/v1"
                    className="w-full rounded-md border border-[var(--of-border-strong)] bg-[var(--of-surface)] px-2.5 py-1.5 font-mono text-xs outline-none focus:border-cyan-500"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="mb-1 block text-[11px] text-[var(--of-text-dim)]">
                      Model
                    </label>
                    <input
                      value={aiSettings.model ?? ''}
                      onChange={(e) => setAiSettings((s) => ({ ...s, model: e.target.value }))}
                      placeholder="gpt-4o-mini"
                      className="w-full rounded-md border border-[var(--of-border-strong)] bg-[var(--of-surface)] px-2.5 py-1.5 font-mono text-xs outline-none focus:border-cyan-500"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] text-[var(--of-text-dim)]">
                      新 API Key（留空保留现有密钥）
                    </label>
                    <input
                      type="password"
                      autoComplete="new-password"
                      value={apiKeyInput}
                      onChange={(e) => setApiKeyInput(e.target.value)}
                      placeholder={aiSettings.hasApiKey ? '已安全加密存储' : '输入密钥'}
                      className="w-full rounded-md border border-[var(--of-border-strong)] bg-[var(--of-surface)] px-2.5 py-1.5 font-mono text-xs outline-none focus:border-cyan-500"
                    />
                  </div>
                </div>
              </div>
            )}

            <div className="mt-3 flex items-center justify-between">
              <span className="text-[11px] text-emerald-600 dark:text-emerald-400">
                {settingsMsg ?? ''}
              </span>
              <button
                type="button"
                disabled={savingSettings}
                onClick={() => void handleSaveSettings()}
                className="flex items-center gap-1.5 rounded-md bg-cyan-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-cyan-500 disabled:opacity-60"
              >
                {savingSettings && <Loader2 className="h-3 w-3 animate-spin" />}
                保存配置
              </button>
            </div>
          </div>
        )}

        {/* Messages Area */}
        <div className="flex-1 space-y-4 overflow-y-auto px-4 py-4">
          {loadingHistory && messages.length === 0 ? (
            <div className="flex items-center justify-center py-10 text-xs text-[var(--of-text-dim)]">
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              读取我的历史对话…
            </div>
          ) : messages.length === 0 ? (
            <div className="space-y-4 py-4">
              <div className="rounded-xl border border-[var(--of-border)] bg-[var(--of-surface-elevated)] p-4">
                <div className="mb-1.5 flex items-center gap-2 text-sm font-semibold">
                  <Bot className="h-4 w-4 text-cyan-500" />
                  跨系统工业副驾驶已就绪
                </div>
                <p className="text-xs leading-relaxed text-[var(--of-text-muted)]">
                  我可以读取您当前启用的{' '}
                  <strong className="font-mono text-[var(--of-text)]">
                    {activeSystems.length}
                  </strong>{' '}
                  套系统实时数据，生成带证据链的分析及服务端签发的可审批动作提案。
                </p>
              </div>
              <div>
                <div className="mb-2 text-[11px] font-medium text-[var(--of-text-dim)]">
                  {appMode === 'demo' ? '演示演练场景（点击直发）' : '常用实时分析场景'}
                </div>
                <div className="flex flex-wrap gap-2">
                  {quickPrompts.map((item) => (
                    <button
                      key={item.label}
                      type="button"
                      onClick={() => void sendMessage(item.prompt)}
                      className="rounded-lg border border-[var(--of-border-strong)] bg-[var(--of-surface-elevated)] px-3 py-1.5 text-left text-xs font-medium text-[var(--of-text)] transition-colors hover:border-cyan-500/50 hover:bg-[var(--of-accent-soft)] hover:text-sky-700 dark:hover:text-cyan-300"
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          ) : (
            messages.map((msg) => {
              // Prefer authoritative server proposals from proposalMap
              const cardProposals: ActionProposal[] =
                msg.proposals && msg.proposals.length > 0
                  ? msg.proposals.map((p) => proposalMap[p.id] ?? p)
                  : (msg.actionCards ?? [])
                      .map((c) => proposalMap[c.id])
                      .filter((p): p is ActionProposal => Boolean(p));

              return (
                <div
                  key={msg.id}
                  className={`of-fade-in flex flex-col ${
                    msg.role === 'user' ? 'items-end' : 'items-start'
                  }`}
                >
                  <div
                    className={`max-w-[94%] rounded-xl px-3.5 py-2.5 ${
                      msg.role === 'user'
                        ? 'border border-cyan-500/30 bg-cyan-500/15 text-[var(--of-text)]'
                        : 'w-full border border-[var(--of-border)] bg-[var(--of-surface-elevated)] text-[var(--of-text-muted)]'
                    }`}
                  >
                    {msg.role === 'user' ? (
                      <div className="text-[13px]">{msg.content}</div>
                    ) : (
                      <div className="space-y-3">
                        <div className="flex items-center justify-between text-[10px] text-[var(--of-text-dim)]">
                          <span className="flex items-center gap-1 font-mono">
                            <Cpu className="h-3 w-3 text-cyan-500" />
                            {msg.mode === 'llm_openai_compatible'
                              ? 'OpenAI Compatible'
                              : 'Live-Data Reasoner'}
                          </span>
                          {msg.usedTools && msg.usedTools.length > 0 && (
                            <span className="font-mono">{msg.usedTools.length} 个工具已调用</span>
                          )}
                        </div>

                        {/* Explicit AI Degradation Banner */}
                        {msg.degraded && (
                          <div className="flex items-start gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-2.5 py-2 text-[11px] text-amber-700 dark:text-amber-300">
                            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                            <div>
                              <span className="font-semibold">已安全降级至内置实时引擎：</span>
                              <span>{msg.degradeReason || '外部模型当前不可用或未启用'}</span>
                            </div>
                          </div>
                        )}

                        {renderFormattedText(msg.content)}

                        {/* Reasoning Steps Accordion */}
                        {msg.reasoningSteps && msg.reasoningSteps.length > 0 && (
                          <div className="rounded-lg border border-[var(--of-border)] bg-[var(--of-surface)]">
                            <button
                              type="button"
                              onClick={() =>
                                setOpenReasoning((prev) => ({
                                  ...prev,
                                  [msg.id]: !prev[msg.id],
                                }))
                              }
                              className="flex w-full items-center justify-between px-3 py-2 text-[11px] font-medium text-[var(--of-text)]"
                            >
                              <span className="flex items-center gap-1.5">
                                {openReasoning[msg.id] ? (
                                  <ChevronDown className="h-3.5 w-3.5 text-cyan-500" />
                                ) : (
                                  <ChevronRight className="h-3.5 w-3.5 text-cyan-500" />
                                )}
                                AI 推理证据链（{msg.reasoningSteps.length} 步）
                              </span>
                              <span className="font-mono text-[10px] text-[var(--of-text-dim)]">
                                展开/收起
                              </span>
                            </button>
                            {openReasoning[msg.id] && (
                              <div className="space-y-2 border-t border-[var(--of-border)] px-3 py-2.5">
                                {msg.reasoningSteps.map((step) => (
                                  <div key={step.step} className="flex gap-2.5 text-[11px]">
                                    <span className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-cyan-500/15 font-mono text-[10px] font-semibold text-cyan-600 dark:text-cyan-400">
                                      {step.step}
                                    </span>
                                    <div className="min-w-0 flex-1">
                                      <div className="flex flex-wrap items-center gap-1.5">
                                        <span className="rounded bg-[var(--of-bg-subtle)] px-1 py-0.5 font-mono text-[10px] font-semibold text-[var(--of-text)]">
                                          {step.system}
                                        </span>
                                        <span className="font-medium text-[var(--of-text)]">
                                          {step.action}
                                        </span>
                                        {step.evidenceCount !== undefined && (
                                          <span className="font-mono text-[10px] text-[var(--of-text-dim)]">
                                            [{step.evidenceCount} 条证据]
                                          </span>
                                        )}
                                      </div>
                                      <div className="mt-0.5 text-[var(--of-text-muted)]">
                                        {step.finding}
                                      </div>
                                    </div>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        )}

                        {/* Server-Authoritative Proposal Cards */}
                        {cardProposals.length > 0 && (
                          <div className="space-y-2">
                            <div className="text-[11px] font-medium text-[var(--of-text-dim)]">
                              服务端签名动作提案（审批状态实时持久化）
                            </div>
                            {cardProposals.map((prop) => {
                              const risk = RISK_STYLES[prop.riskLevel] ?? RISK_STYLES.medium;
                              const st =
                                PROPOSAL_STATUS_META[prop.status] ??
                                PROPOSAL_STATUS_META.PENDING_APPROVAL;
                              const feedback = proposalFeedback[prop.id];
                              const busy = Boolean(busyProposal[prop.id]);
                              const isSelfHighRisk =
                                prop.riskLevel === 'high' && prop.proposerId === user?.id;
                              const canApprove =
                                prop.riskLevel === 'high'
                                  ? hasPermission('ai:approve:high') && !isSelfHighRisk
                                  : hasPermission('ai:approve:low');

                              return (
                                <div
                                  key={prop.id}
                                  className="rounded-lg border border-[var(--of-border-strong)] bg-[var(--of-surface)] p-3"
                                >
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <span className="rounded border border-cyan-500/30 bg-cyan-500/10 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-sky-700 dark:text-cyan-300">
                                      {prop.targetSystem}
                                    </span>
                                    <span
                                      className={`rounded border px-1.5 py-0.5 text-[10px] font-medium ${risk.cls}`}
                                    >
                                      {risk.label}
                                    </span>
                                    <span
                                      className={`rounded border px-1.5 py-0.5 text-[10px] font-medium ${st.cls}`}
                                    >
                                      {st.label}
                                    </span>
                                    {prop.riskLevel === 'high' && (
                                      <span className="inline-flex items-center gap-1 rounded border border-rose-500/30 bg-rose-500/10 px-1.5 py-0.5 text-[10px] font-medium text-rose-600 dark:text-rose-300">
                                        <ShieldAlert className="h-3 w-3" />
                                        需双人复核（不可自批）
                                      </span>
                                    )}
                                  </div>

                                  <div className="mt-1.5 text-xs font-semibold text-[var(--of-text)]">
                                    {prop.title}
                                  </div>
                                  <p className="mt-1 text-[11px] text-[var(--of-text-muted)]">
                                    {prop.description}
                                  </p>
                                  <div className="mt-1.5 font-mono text-[10px] text-[var(--of-text-dim)]">
                                    ID: {prop.id} · 提议人: {prop.proposerName}
                                  </div>

                                  {/* Controls by status */}
                                  {prop.status === 'PENDING_APPROVAL' && (
                                    <div className="mt-2.5 flex flex-wrap items-center gap-2">
                                      <button
                                        type="button"
                                        disabled={!canApprove || busy}
                                        onClick={() => void handleApprove(prop.id)}
                                        title={
                                          isSelfHighRisk
                                            ? '高风险提案须由其他具备高风险审批权的管理员复核'
                                            : undefined
                                        }
                                        className="flex items-center gap-1 rounded-md bg-emerald-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-emerald-500 disabled:opacity-40"
                                      >
                                        {busy ? (
                                          <Loader2 className="h-3 w-3 animate-spin" />
                                        ) : (
                                          <Check className="h-3 w-3" />
                                        )}
                                        批准
                                      </button>
                                      <button
                                        type="button"
                                        disabled={busy}
                                        onClick={() => {
                                          setRejectDraftId(
                                            rejectDraftId === prop.id ? null : prop.id,
                                          );
                                          setRejectReason('');
                                        }}
                                        className="flex items-center gap-1 rounded-md border border-rose-500/40 bg-rose-500/10 px-2.5 py-1 text-[11px] font-medium text-rose-600 hover:bg-rose-500/20 disabled:opacity-40 dark:text-rose-300"
                                      >
                                        <XCircle className="h-3 w-3" />
                                        驳回
                                      </button>
                                    </div>
                                  )}

                                  {rejectDraftId === prop.id && (
                                    <div className="mt-2 flex items-center gap-2">
                                      <input
                                        value={rejectReason}
                                        onChange={(e) => setRejectReason(e.target.value)}
                                        placeholder="填写驳回原因（可选）"
                                        className="flex-1 rounded border border-[var(--of-border-strong)] bg-[var(--of-surface-elevated)] px-2 py-1 text-[11px] outline-none focus:border-rose-500"
                                      />
                                      <button
                                        type="button"
                                        disabled={busy}
                                        onClick={() => void handleReject(prop.id)}
                                        className="rounded bg-rose-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-rose-500"
                                      >
                                        确认驳回
                                      </button>
                                    </div>
                                  )}

                                  {prop.status === 'APPROVED' && (
                                    <div className="mt-2.5 flex items-center gap-2">
                                      <button
                                        type="button"
                                        disabled={busy}
                                        onClick={() => void handleExecute(prop.id)}
                                        className="flex items-center gap-1 rounded-md bg-cyan-600 px-3 py-1 text-[11px] font-medium text-white hover:bg-cyan-500 disabled:opacity-50"
                                      >
                                        {busy ? (
                                          <Loader2 className="h-3 w-3 animate-spin" />
                                        ) : (
                                          <Play className="h-3 w-3" />
                                        )}
                                        执行提案
                                      </button>
                                      {prop.approvedBy && (
                                        <span className="font-mono text-[10px] text-[var(--of-text-dim)]">
                                          已由 {prop.approvedBy} 批准
                                        </span>
                                      )}
                                    </div>
                                  )}

                                  {(feedback || prop.executionResult || prop.rejectionReason) && (
                                    <div
                                      className={`mt-2 flex items-start gap-1.5 rounded-md border px-2 py-1.5 text-[11px] ${
                                        (feedback && !feedback.ok) || prop.status === 'REJECTED'
                                          ? 'border-rose-500/30 bg-rose-500/10 text-rose-600 dark:text-rose-300'
                                          : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                                      }`}
                                    >
                                      {(feedback && !feedback.ok) || prop.status === 'REJECTED' ? (
                                        <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />
                                      ) : (
                                        <CheckCircle2 className="mt-0.5 h-3 w-3 shrink-0" />
                                      )}
                                      <span>
                                        {feedback?.text ||
                                          prop.executionResult ||
                                          `驳回原因：${prop.rejectionReason}`}
                                      </span>
                                    </div>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              );
            })
          )}

          {sending && (
            <div className="flex items-center gap-2 rounded-xl border border-[var(--of-border)] bg-[var(--of-surface-elevated)] px-3.5 py-2.5 text-xs text-[var(--of-text-muted)]">
              <Loader2 className="h-3.5 w-3.5 animate-spin text-cyan-500" />
              正在跨系统检索实时数据并构建推理链…
            </div>
          )}
          <div ref={bottomRef} />
        </div>

        {/* Quick prompts strip */}
        {messages.length > 0 && (
          <div className="flex gap-1.5 overflow-x-auto border-t border-[var(--of-border)] px-4 py-2">
            {quickPrompts.map((item) => (
              <button
                key={item.label}
                type="button"
                onClick={() => void sendMessage(item.prompt)}
                className="shrink-0 rounded-full border border-[var(--of-border)] bg-[var(--of-surface-elevated)] px-2.5 py-1 text-[11px] text-[var(--of-text-muted)] transition-colors hover:border-cyan-500/40 hover:text-sky-700 dark:hover:text-cyan-300"
              >
                {item.label}
              </button>
            ))}
          </div>
        )}

        {/* Composer Input */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void sendMessage(input);
          }}
          className="border-t border-[var(--of-border)] bg-[var(--of-bg-subtle)] p-3"
        >
          <div className="flex items-end gap-2">
            <textarea
              rows={2}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  void sendMessage(input);
                }
              }}
              placeholder="输入跨系统工业问题（Shift+Enter 换行）"
              className="flex-1 resize-none rounded-lg border border-[var(--of-border-strong)] bg-[var(--of-surface)] px-3 py-2 text-xs text-[var(--of-text)] outline-none placeholder:text-[var(--of-text-dim)] focus:border-cyan-500"
            />
            <button
              type="submit"
              disabled={!input.trim() || sending}
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-cyan-600 text-white transition-colors hover:bg-cyan-500 disabled:opacity-40"
              title="发送"
            >
              <Send className="h-4 w-4" />
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}
