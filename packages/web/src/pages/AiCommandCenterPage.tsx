import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Bot,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Cpu,
  ExternalLink,
  Loader2,
  Send,
  Settings2,
  ShieldAlert,
  Sparkles,
  Trash2,
  Wrench,
  XCircle,
} from 'lucide-react';
import type { AiActionCard, AiMessage } from '@omnifactory/shared';
import { api, type AiCapabilities, type AiSettingsState } from '../api/client';
import { usePlatform } from '../context/PlatformContext';

const FLAGSHIP_PROMPTS = [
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

export function AiCommandCenterPage() {
  const { activeSystems, dataVersion, bumpDataVersion } = usePlatform();
  const [capabilities, setCapabilities] = useState<AiCapabilities | null>(null);
  const [messages, setMessages] = useState<AiMessage[]>([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [expandedSteps, setExpandedSteps] = useState<Record<string, boolean>>({});
  const [executingCardId, setExecutingCardId] = useState<string | null>(null);

  // BYOK LLM settings
  const [settings, setSettings] = useState<AiSettingsState>({
    provider: 'builtin',
    baseUrl: 'https://api.openai.com/v1',
    apiKey: '',
    model: 'gpt-4o-mini',
  });
  const [savingSettings, setSavingSettings] = useState(false);
  const [settingsNotice, setSettingsNotice] = useState<string | null>(null);

  const endRef = useRef<HTMLDivElement>(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [caps, hist, st] = await Promise.all([
        api.getAiCapabilities(),
        api.getAiHistory('global'),
        api.getAiSettings(),
      ]);
      setCapabilities(caps);
      setMessages(hist);
      setSettings((prev) => ({
        provider: st.provider ?? 'builtin',
        baseUrl: st.baseUrl || prev.baseUrl || 'https://api.openai.com/v1',
        apiKey: '',
        model: st.model || prev.model || 'gpt-4o-mini',
        hasApiKey: st.hasApiKey,
      }));
    } catch {
      // keep resilient UI
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll, dataVersion]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, busy]);

  const handleSend = async (promptText: string) => {
    const trimmed = promptText.trim();
    if (!trimmed || busy) return;
    setBusy(true);
    setInput('');
    const localUser: AiMessage = {
      id: `local-${Date.now()}`,
      sessionId: 'global',
      role: 'user',
      content: trimmed,
      mode: settings.provider === 'openai_compatible' ? 'llm_openai_compatible' : 'builtin_live_data',
      activeSystems,
      createdAt: new Date().toISOString(),
    };
    setMessages((prev) => [...prev, localUser]);

    try {
      const reply = await api.aiChat({ message: trimmed, sessionId: 'global' });
      setMessages((prev) => [...prev, reply]);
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

  const handleExecuteCard = async (msgId: string, card: AiActionCard) => {
    setExecutingCardId(card.id);
    try {
      const res = await api.executeAiAction(card);
      setMessages((prev) =>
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
      bumpDataVersion();
    } catch (err) {
      setSettingsNotice(`动作执行失败：${err instanceof Error ? err.message : '未知错误'}`);
    } finally {
      setExecutingCardId(null);
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingSettings(true);
    setSettingsNotice(null);
    try {
      const updated = await api.updateAiSettings({
        provider: settings.provider,
        baseUrl: settings.baseUrl,
        apiKey: settings.apiKey || undefined,
        model: settings.model,
      });
      setSettings((prev) => ({
        ...prev,
        provider: updated.provider,
        baseUrl: updated.baseUrl ?? prev.baseUrl,
        model: updated.model ?? prev.model,
        hasApiKey: updated.hasApiKey,
        apiKey: '',
      }));
      setSettingsNotice('模型配置已保存，立即生效。');
    } catch (err) {
      setSettingsNotice(`保存失败：${err instanceof Error ? err.message : '未知错误'}`);
    } finally {
      setSavingSettings(false);
    }
  };

  const enabledTools = capabilities?.enabledTools ?? [];
  const disabledTools = capabilities?.disabledTools ?? [];

  return (
    <div className="space-y-4 of-fade-in">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900 dark:text-slate-100">
            AI 跨系统指挥中心
          </h1>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            动态工具矩阵实时跟随租户已选系统（当前已启用 {activeSystems.length}/16 个系统）
          </p>
        </div>
        <Link
          to="/composer"
          className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-500/40 bg-cyan-500/10 px-3 py-1.5 text-xs font-semibold text-cyan-700 hover:bg-cyan-500/20 dark:text-cyan-300"
        >
          调整系统组合
          <ExternalLink className="h-3.5 w-3.5" />
        </Link>
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[290px_1fr_290px]">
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

        {/* Center: Multi-turn Chat Orchestrator */}
        <div className="flex flex-col rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900 h-[720px] overflow-hidden">
          <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3 dark:border-slate-800">
            <div className="flex items-center gap-2">
              <Bot className="h-4 w-4 text-cyan-500" />
              <span className="text-xs font-bold text-slate-900 dark:text-slate-100">
                跨系统协同编排对话
              </span>
              <span className="rounded bg-cyan-500/15 px-2 py-0.5 font-mono text-[10px] font-semibold text-cyan-700 dark:text-cyan-300">
                {settings.provider === 'openai_compatible' ? `BYOK · ${settings.model}` : '内置实时数据引擎'}
              </span>
            </div>
            {messages.length > 0 && (
              <button
                type="button"
                onClick={() => void handleClear()}
                className="inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] text-slate-400 hover:bg-rose-500/10 hover:text-rose-500"
              >
                <Trash2 className="h-3.5 w-3.5" />
                清空会话
              </button>
            )}
          </div>

          <div className="flex-1 overflow-y-auto p-4 space-y-4">
            {messages.length === 0 && (
              <div className="space-y-4 py-6">
                <div className="text-center">
                  <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-cyan-500/15 text-cyan-600 dark:text-cyan-400">
                    <Sparkles className="h-6 w-6" />
                  </div>
                  <h3 className="mt-3 text-sm font-bold text-slate-900 dark:text-slate-100">
                    选择旗舰工业场景，一键触发跨系统推理
                  </h3>
                  <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                    AI 仅会调用左侧处于在线状态的系统工具，并输出可批准执行的 Action Card。
                  </p>
                </div>
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  {FLAGSHIP_PROMPTS.map((item) => (
                    <button
                      key={item.title}
                      type="button"
                      onClick={() => void handleSend(item.prompt)}
                      className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 text-left transition hover:border-cyan-500 hover:bg-cyan-500/5 dark:border-slate-800 dark:bg-slate-950/60"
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
                <div className="whitespace-pre-wrap leading-relaxed">{msg.content}</div>

                {/* Used tools chips */}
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

                {/* Reasoning chain */}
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
                            <span className="text-slate-600 dark:text-slate-400">{st.finding}</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {/* Action Cards */}
                {msg.actionCards && msg.actionCards.length > 0 && (
                  <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
                    {msg.actionCards.map((card) => (
                      <div
                        key={card.id}
                        className="rounded-xl border border-cyan-500/35 bg-white p-3 dark:bg-slate-900"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <span className="text-xs font-bold text-slate-900 dark:text-slate-100">
                            {card.title}
                          </span>
                          <span className="shrink-0 rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[9px] font-semibold text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                            {card.targetSystem}
                          </span>
                        </div>
                        <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                          {card.description}
                        </p>
                        <div className="mt-2.5 flex items-center justify-between">
                          <span
                            className={`inline-flex items-center gap-1 text-[10px] font-semibold ${
                              card.riskLevel === 'high'
                                ? 'text-rose-500'
                                : card.riskLevel === 'medium'
                                ? 'text-amber-500'
                                : 'text-emerald-500'
                            }`}
                          >
                            <ShieldAlert className="h-3 w-3" />
                            风险: {card.riskLevel}
                          </span>
                          {card.executed ? (
                            <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-600 dark:text-emerald-400">
                              <CheckCircle2 className="h-3.5 w-3.5" />
                              已执行
                            </span>
                          ) : (
                            <button
                              type="button"
                              disabled={executingCardId === card.id}
                              onClick={() => void handleExecuteCard(msg.id, card)}
                              className="inline-flex items-center gap-1 rounded-md bg-cyan-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-cyan-500 disabled:opacity-60"
                            >
                              {executingCardId === card.id && (
                                <Loader2 className="h-3 w-3 animate-spin" />
                              )}
                              批准执行
                            </button>
                          )}
                        </div>
                        {card.executed && card.executionResult && (
                          <div className="mt-1.5 rounded bg-emerald-500/10 px-2 py-1 text-[10px] text-emerald-700 dark:text-emerald-300">
                            {card.executionResult}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ))}

            {busy && (
              <div className="flex items-center gap-2 text-xs text-slate-400">
                <Loader2 className="h-4 w-4 animate-spin text-cyan-500" />
                正在并行查询跨系统实时事实源并构建行动方案…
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
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="输入跨系统协同问题，例如：分析100台月底交付风险…"
              className="flex-1 rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs outline-none focus:border-cyan-500 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
            />
            <button
              type="submit"
              disabled={busy || !input.trim()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-cyan-600 px-4 py-2 text-xs font-semibold text-white hover:bg-cyan-500 disabled:opacity-50"
            >
              <Send className="h-3.5 w-3.5" />
              发送
            </button>
          </form>
        </div>

        {/* Right: BYOK LLM Configuration */}
        <form
          onSubmit={handleSaveSettings}
          className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900 space-y-4 h-fit"
        >
          <div className="flex items-center gap-2 border-b border-slate-200 pb-3 dark:border-slate-800">
            <Settings2 className="h-4 w-4 text-cyan-500" />
            <h3 className="text-xs font-bold text-slate-900 dark:text-slate-100">
              LLM 推理引擎配置 (BYOK)
            </h3>
          </div>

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
                checked={settings.provider === 'builtin'}
                onChange={() => setSettings({ ...settings, provider: 'builtin' })}
                className="mt-0.5 accent-cyan-500"
              />
              <div>
                <div className="font-semibold text-slate-900 dark:text-slate-100">
                  内置实时数据推理引擎
                </div>
                <p className="mt-0.5 text-[10px] text-slate-500 dark:text-slate-400">
                  零配置开箱即用，直接基于 SQLite 实时单据与规则生成推理链与 Action Card。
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
                checked={settings.provider === 'openai_compatible'}
                onChange={() => setSettings({ ...settings, provider: 'openai_compatible' })}
                className="mt-0.5 accent-cyan-500"
              />
              <div>
                <div className="font-semibold text-slate-900 dark:text-slate-100">
                  OpenAI 兼容 API
                </div>
                <p className="mt-0.5 text-[10px] text-slate-500 dark:text-slate-400">
                  支持接入 DeepSeek、Qwen、OpenAI 或私有化 vLLM 网关。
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
                  value={settings.baseUrl ?? ''}
                  onChange={(e) => setSettings({ ...settings, baseUrl: e.target.value })}
                  placeholder="https://api.openai.com/v1"
                  className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-[11px] outline-none focus:border-cyan-500 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="mb-1 block font-medium text-slate-600 dark:text-slate-300">
                  模型名称 (Model)
                </label>
                <input
                  value={settings.model ?? ''}
                  onChange={(e) => setSettings({ ...settings, model: e.target.value })}
                  placeholder="gpt-4o-mini"
                  className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-[11px] outline-none focus:border-cyan-500 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="mb-1 block font-medium text-slate-600 dark:text-slate-300">
                  API Key {settings.hasApiKey ? '（已安全保存，留空不修改）' : ''}
                </label>
                <input
                  type="password"
                  value={settings.apiKey ?? ''}
                  onChange={(e) => setSettings({ ...settings, apiKey: e.target.value })}
                  placeholder="sk-..."
                  className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-[11px] outline-none focus:border-cyan-500 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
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
            disabled={savingSettings}
            className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg bg-cyan-600 px-3 py-2 text-xs font-semibold text-white hover:bg-cyan-500 disabled:opacity-60"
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
