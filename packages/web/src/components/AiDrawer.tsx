import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Cpu,
  KeyRound,
  Loader2,
  Play,
  Send,
  Settings,
  Sparkles,
  Trash2,
  Wrench,
  X,
} from 'lucide-react';
import type { AiActionCard, AiMessage, SystemCode } from '@omnifactory/shared';
import { SYSTEM_MAP } from '@omnifactory/shared';
import { api, type AiSettingsState } from '../api/client';
import { usePlatform } from '../context/PlatformContext';

const FLAGSHIP_PROMPTS: { label: string; prompt: string }[] = [
  {
    label: '100台设备月底交付分析',
    prompt: '客户 SO-2026-100 要 100 台设备月底交付，请综合当前启用的系统分析现货、在制、供应链瓶颈与建议动作。',
  },
  {
    label: 'ECN B版变更影响',
    prompt: '分析 ECN-2026-019 从 A 版升级到 B 版的工程变更影响范围，区分已完工库存、待检批次和在制工单。',
  },
  {
    label: 'RM-CTRL-202604A 批次追溯',
    prompt: '对原材料批次 RM-CTRL-202604A 执行正反向质量追溯，列出受影响的工单、序列号、发运单和处置建议。',
  },
  {
    label: 'CNC-04过热与排程瓶颈',
    prompt: '检查 CNC-04 主轴温升告警和 APS 有限产能瓶颈负载，给出维护与重排方案。',
  },
  {
    label: '丢失回执对账',
    prompt: '检查当前存在 DELIVERED_ACK_LOST 或 FAILED 状态的跨系统事件，说明防重复扣账恢复策略并生成对账动作。',
  },
];

const RISK_STYLES: Record<AiActionCard['riskLevel'], { label: string; cls: string }> = {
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

export function AiDrawer() {
  const {
    activeSystems,
    aiDrawerOpen,
    setAiDrawerOpen,
    aiDrawerPrompt,
    clearAiDrawerPrompt,
    focusedAiSystem,
    bumpDataVersion,
  } = usePlatform();

  const [messages, setMessages] = useState<AiMessage[]>([]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [openReasoning, setOpenReasoning] = useState<Record<string, boolean>>({});
  const [executingCard, setExecutingCard] = useState<Record<string, boolean>>({});
  const [cardResults, setCardResults] = useState<Record<string, { ok: boolean; text: string }>>({});
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [aiSettings, setAiSettings] = useState<AiSettingsState>({
    provider: 'builtin',
    baseUrl: 'https://api.openai.com/v1',
    apiKey: '',
    model: 'gpt-4o-mini',
  });
  const [savingSettings, setSavingSettings] = useState(false);
  const [settingsMsg, setSettingsMsg] = useState<string | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const sessionId = 'global';

  const loadHistory = useCallback(async () => {
    setLoadingHistory(true);
    try {
      const [hist, settings] = await Promise.all([
        api.getAiHistory(sessionId),
        api.getAiSettings().catch(() => null),
      ]);
      setMessages(hist);
      if (settings) {
        setAiSettings((prev) => ({
          ...prev,
          provider: settings.provider || 'builtin',
          baseUrl: settings.baseUrl || prev.baseUrl,
          model: settings.model || prev.model,
          apiKey: settings.apiKey || '',
          hasApiKey: settings.hasApiKey,
        }));
      }
    } catch {
      // ignore initial error
    } finally {
      setLoadingHistory(false);
    }
  }, []);

  useEffect(() => {
    if (aiDrawerOpen) {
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
        if (reply.reasoningSteps && reply.reasoningSteps.length > 0) {
          setOpenReasoning((prev) => ({ ...prev, [reply.id]: true }));
        }
      } catch (err) {
        setMessages((prev) => [
          ...prev,
          {
            id: `err-${Date.now()}`,
            sessionId,
            role: 'assistant',
            content: `调用 AI 协同引擎失败：${err instanceof Error ? err.message : '未知错误'}`,
            mode: 'builtin_live_data',
            activeSystems: [...activeSystems],
            createdAt: new Date().toISOString(),
          },
        ]);
      } finally {
        setSending(false);
      }
    },
    [activeSystems, sending],
  );

  // Triggered when another page invokes openAiWithPrompt(...)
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
      setCardResults({});
    } catch {
      // ignore
    }
  };

  const handleExecuteCard = async (card: AiActionCard) => {
    setExecutingCard((prev) => ({ ...prev, [card.id]: true }));
    try {
      const res = await api.executeAiAction(card);
      setCardResults((prev) => ({
        ...prev,
        [card.id]: {
          ok: res.success,
          text: res.result + (res.event ? `（事件 ${res.event.eventId}）` : ''),
        },
      }));
      if (res.success) {
        bumpDataVersion();
      }
    } catch (err) {
      setCardResults((prev) => ({
        ...prev,
        [card.id]: {
          ok: false,
          text: err instanceof Error ? err.message : '执行失败',
        },
      }));
    } finally {
      setExecutingCard((prev) => ({ ...prev, [card.id]: false }));
    }
  };

  const handleSaveSettings = async () => {
    setSavingSettings(true);
    setSettingsMsg(null);
    try {
      const saved = await api.updateAiSettings({
        provider: aiSettings.provider,
        baseUrl: aiSettings.baseUrl,
        apiKey: aiSettings.apiKey,
        model: aiSettings.model,
      });
      setAiSettings((prev) => ({
        ...prev,
        provider: saved.provider,
        baseUrl: saved.baseUrl,
        model: saved.model,
        apiKey: saved.apiKey || '',
        hasApiKey: saved.hasApiKey,
      }));
      setSettingsMsg('模型配置已保存生效');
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
                  {aiSettings.provider === 'openai_compatible' ? 'BYOK LLM' : 'LIVE-DB 引擎'}
                </span>
              </div>
              <p className="text-[11px] text-[var(--of-text-dim)]">
                工具严格跟随当前已启用的系统作用域执行
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setSettingsOpen((v) => !v)}
              className={`rounded-md p-1.5 transition-colors ${
                settingsOpen
                  ? 'bg-[var(--of-accent-soft)] text-sky-600 dark:text-cyan-400'
                  : 'text-[var(--of-text-dim)] hover:bg-[var(--of-surface-elevated)] hover:text-[var(--of-text)]'
              }`}
              title="模型与 BYOK 设置"
            >
              <Settings className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={handleClear}
              className="rounded-md p-1.5 text-[var(--of-text-dim)] hover:bg-[var(--of-surface-elevated)] hover:text-rose-500"
              title="清空对话记录"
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
              <span className="text-[11px] text-amber-500">当前未启用业务系统，仅可咨询架构治理</span>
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
        {settingsOpen && (
          <div className="border-b border-[var(--of-border-strong)] bg-[var(--of-surface-elevated)] p-4">
            <div className="mb-3 flex items-center justify-between">
              <span className="flex items-center gap-1.5 text-xs font-semibold">
                <KeyRound className="h-3.5 w-3.5 text-cyan-500" />
                LLM 推理引擎配置（BYOK）
              </span>
              <button
                type="button"
                onClick={() => setSettingsOpen(false)}
                className="text-[11px] text-[var(--of-text-dim)] hover:text-[var(--of-text)]"
              >
                收起
              </button>
            </div>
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
                <div className="text-[10px] opacity-80">零配置 · 直连 SQLite</div>
              </button>
              <button
                type="button"
                onClick={() =>
                  setAiSettings((s) => ({ ...s, provider: 'openai_compatible' }))
                }
                className={`rounded-lg border px-2.5 py-2 text-left text-xs transition-colors ${
                  aiSettings.provider === 'openai_compatible'
                    ? 'border-[var(--of-accent-border)] bg-[var(--of-accent-soft)] text-sky-700 dark:text-cyan-300'
                    : 'border-[var(--of-border)] bg-[var(--of-surface)] text-[var(--of-text-muted)]'
                }`}
              >
                <div className="font-semibold">OpenAI 兼容 API</div>
                <div className="text-[10px] opacity-80">支持 DeepSeek / Qwen / GPT</div>
              </button>
            </div>

            {aiSettings.provider === 'openai_compatible' && (
              <div className="space-y-2 text-xs">
                <div>
                  <label className="mb-1 block text-[11px] text-[var(--of-text-dim)]">
                    Base URL
                  </label>
                  <input
                    value={aiSettings.baseUrl ?? ''}
                    onChange={(e) =>
                      setAiSettings((s) => ({ ...s, baseUrl: e.target.value }))
                    }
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
                      onChange={(e) =>
                        setAiSettings((s) => ({ ...s, model: e.target.value }))
                      }
                      placeholder="gpt-4o-mini"
                      className="w-full rounded-md border border-[var(--of-border-strong)] bg-[var(--of-surface)] px-2.5 py-1.5 font-mono text-xs outline-none focus:border-cyan-500"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] text-[var(--of-text-dim)]">
                      API Key
                    </label>
                    <input
                      type="password"
                      value={aiSettings.apiKey ?? ''}
                      onChange={(e) =>
                        setAiSettings((s) => ({ ...s, apiKey: e.target.value }))
                      }
                      placeholder="sk-..."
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
                onClick={handleSaveSettings}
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
              读取历史对话…
            </div>
          ) : messages.length === 0 ? (
            <div className="space-y-4 py-4">
              <div className="rounded-xl border border-[var(--of-border)] bg-[var(--of-surface-elevated)] p-4">
                <div className="mb-1.5 flex items-center gap-2 text-sm font-semibold">
                  <Bot className="h-4 w-4 text-cyan-500" />
                  实时跨系统工业副驾驶已就绪
                </div>
                <p className="text-xs leading-relaxed text-[var(--of-text-muted)]">
                  我可以读取您当前启用的{' '}
                  <strong className="font-mono text-[var(--of-text)]">
                    {activeSystems.length}
                  </strong>{' '}
                  套系统实时 SQLite 数据，自动遵循 SOT 主源边界，给出带证据链的分析并生成可批准执行的业务动作卡。
                </p>
              </div>
              <div>
                <div className="mb-2 text-[11px] font-medium text-[var(--of-text-dim)]">
                  旗舰协同演练场景（点击直发）
                </div>
                <div className="flex flex-wrap gap-2">
                  {FLAGSHIP_PROMPTS.map((item) => (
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
            messages.map((msg) => (
              <div
                key={msg.id}
                className={`of-fade-in flex flex-col ${
                  msg.role === 'user' ? 'items-end' : 'items-start'
                }`}
              >
                <div
                  className={`max-w-[92%] rounded-xl px-3.5 py-2.5 ${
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
                          <span className="font-mono">
                            {msg.usedTools.length} 个工具已调用
                          </span>
                        )}
                      </div>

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
                              点击展开/收起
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

                      {/* Executable Action Cards */}
                      {msg.actionCards && msg.actionCards.length > 0 && (
                        <div className="space-y-2">
                          <div className="text-[11px] font-medium text-[var(--of-text-dim)]">
                            可执行业务动作卡（人机审批执行）
                          </div>
                          {msg.actionCards.map((card) => {
                            const risk = RISK_STYLES[card.riskLevel] ?? RISK_STYLES.medium;
                            const result = cardResults[card.id];
                            const isExec = Boolean(card.executed || result?.ok);
                            const isLoading = Boolean(executingCard[card.id]);
                            return (
                              <div
                                key={card.id}
                                className="rounded-lg border border-[var(--of-border-strong)] bg-[var(--of-surface)] p-3"
                              >
                                <div className="flex items-start justify-between gap-2">
                                  <div className="min-w-0">
                                    <div className="flex flex-wrap items-center gap-1.5">
                                      <span className="rounded border border-cyan-500/30 bg-cyan-500/10 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-sky-700 dark:text-cyan-300">
                                        {card.targetSystem}
                                      </span>
                                      <span
                                        className={`rounded border px-1.5 py-0.5 text-[10px] font-medium ${risk.cls}`}
                                      >
                                        {risk.label}
                                      </span>
                                      <span className="text-xs font-semibold text-[var(--of-text)]">
                                        {card.title}
                                      </span>
                                    </div>
                                    <p className="mt-1 text-[11px] text-[var(--of-text-muted)]">
                                      {card.description}
                                    </p>
                                  </div>
                                  <button
                                    type="button"
                                    disabled={isExec || isLoading}
                                    onClick={() => void handleExecuteCard(card)}
                                    className={`flex shrink-0 items-center gap-1 rounded-md px-2.5 py-1.5 text-[11px] font-medium transition-colors ${
                                      isExec
                                        ? 'border border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                                        : 'bg-cyan-600 text-white hover:bg-cyan-500 disabled:opacity-60'
                                    }`}
                                  >
                                    {isLoading ? (
                                      <Loader2 className="h-3 w-3 animate-spin" />
                                    ) : isExec ? (
                                      <CheckCircle2 className="h-3 w-3" />
                                    ) : (
                                      <Play className="h-3 w-3" />
                                    )}
                                    {isExec ? '已执行' : '批准执行'}
                                  </button>
                                </div>
                                {(result || card.executionResult) && (
                                  <div
                                    className={`mt-2 flex items-start gap-1.5 rounded-md border px-2 py-1.5 text-[11px] ${
                                      result && !result.ok
                                        ? 'border-rose-500/30 bg-rose-500/10 text-rose-600 dark:text-rose-300'
                                        : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                                    }`}
                                  >
                                    {result && !result.ok ? (
                                      <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />
                                    ) : (
                                      <CheckCircle2 className="mt-0.5 h-3 w-3 shrink-0" />
                                    )}
                                    <span>{result?.text || card.executionResult}</span>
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
            ))
          )}

          {sending && (
            <div className="flex items-center gap-2 rounded-xl border border-[var(--of-border)] bg-[var(--of-surface-elevated)] px-3.5 py-2.5 text-xs text-[var(--of-text-muted)]">
              <Loader2 className="h-3.5 w-3.5 animate-spin text-cyan-500" />
              正在跨系统检索实时数据并构建推理链…
            </div>
          )}
          <div ref={bottomRef} />
        </div>

        {/* Quick prompts strip when messages exist */}
        {messages.length > 0 && (
          <div className="flex gap-1.5 overflow-x-auto border-t border-[var(--of-border)] px-4 py-2">
            {FLAGSHIP_PROMPTS.map((item) => (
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
              placeholder="输入跨系统工业问题，例如：100台设备月底能按时交付吗？"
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
