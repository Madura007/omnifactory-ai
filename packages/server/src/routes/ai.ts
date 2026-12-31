import { Router } from 'express';
import {
  SYSTEM_CODES,
  SYSTEM_MAP,
  type AiActionCard,
  type AiMessage,
  type SystemCode,
  type TenantConfig,
} from '@omnifactory/shared';
import type { AppDatabase } from '../db/database.js';
import type { EventBus } from '../services/eventBus.js';
import { executeActionCard } from '../ai/actionExecutor.js';
import {
  FLAGSHIP_SCENARIOS,
  runCrossSystemReasoning,
  runSystemCopilot,
} from '../ai/industrialReasoner.js';
import {
  isMaskedApiKeyPlaceholder,
  maskApiKey,
  resolveLlmConfig,
  runLlmWithTools,
} from '../ai/llmClient.js';
import { getToolCatalog } from '../ai/toolRegistry.js';

function buildSystemPrompt(activeSystems: SystemCode[], focusedSystem?: SystemCode): string {
  const activeNames = activeSystems.map((c) => `${c}(${SYSTEM_MAP[c].name})`).join('、');
  return [
    '你是 OmniFactory AI 的跨系统工业智能协同中枢。',
    `当前租户已启用 ${activeSystems.length}/${SYSTEM_CODES.length} 套系统：${activeNames}。`,
    focusedSystem ? `当前用户聚焦在系统：${focusedSystem}（${SYSTEM_MAP[focusedSystem].name}）。` : '',
    '严格约束：',
    '1. 只能调用工具列表中已启用的工具读取真实 SQLite 数据，不得编造不存在的单据号或数量。',
    '2. 若相关系统未启用，必须明确说明并引用 Source-of-Truth 兜底规则。',
    '3. 输出结构清晰的中文分析，优先引用具体单据号、数量、状态与可执行建议。',
  ]
    .filter(Boolean)
    .join('\n');
}

export function createAiRouter(db: AppDatabase, eventBus: EventBus): Router {
  const router = Router();

  router.get('/capabilities', (_req, res) => {
    const config = db.getTenantConfig();
    const activeSystems = config.selectedSystems;
    const catalog = getToolCatalog(activeSystems);
    const enabledTools = catalog.filter((t) => t.enabled);
    const disabledTools = catalog.filter((t) => !t.enabled);
    const llm = resolveLlmConfig(config.aiSettings);

    const llmState = {
      configured: llm.configured,
      provider: llm.provider,
      baseUrl: llm.baseUrl,
      model: llm.model,
      apiKeyMasked: maskApiKey(llm.apiKey),
      apiKey: maskApiKey(llm.apiKey),
      hasApiKey: Boolean(llm.apiKey),
      source: llm.source,
    };

    const normalizeTool = <T extends { disabledReason?: string }>(t: T) => ({
      ...t,
      ...(t.disabledReason ? { reason: t.disabledReason } : {}),
    });

    res.json({
      activeSystems,
      totalSystems: SYSTEM_CODES.length,
      totalTools: catalog.length,
      enabledTools: enabledTools.map(normalizeTool),
      disabledTools: disabledTools.map(normalizeTool),
      llm: llmState,
      llmConfigured: llm.configured,
      provider: llmState,
      flagshipScenarios: FLAGSHIP_SCENARIOS,
    });
  });

  router.get('/settings', (_req, res) => {
    const config = db.getTenantConfig();
    const llm = resolveLlmConfig(config.aiSettings);
    const masked = maskApiKey(config.aiSettings?.apiKey ?? llm.apiKey);

    res.json({
      provider: config.aiSettings?.provider ?? llm.provider,
      baseUrl: config.aiSettings?.baseUrl ?? llm.baseUrl,
      model: config.aiSettings?.model ?? llm.model,
      apiKeyMasked: masked,
      apiKey: masked,
      hasApiKey: Boolean(masked),
      configured: llm.configured,
      source: llm.source,
    });
  });

  router.put('/settings', (req, res) => {
    const config = db.getTenantConfig();
    const body = (req.body ?? {}) as {
      provider?: 'builtin' | 'openai_compatible';
      baseUrl?: string;
      apiKey?: string;
      model?: string;
    };

    const provider: 'builtin' | 'openai_compatible' =
      body.provider === 'openai_compatible' ? 'openai_compatible' : 'builtin';

    const existingKey = config.aiSettings?.apiKey ?? '';
    let nextApiKey = existingKey;
    if (typeof body.apiKey === 'string') {
      const trimmed = body.apiKey.trim();
      if (!trimmed) {
        nextApiKey = '';
      } else if (isMaskedApiKeyPlaceholder(trimmed)) {
        nextApiKey = existingKey;
      } else {
        nextApiKey = trimmed;
      }
    }

    const nextSettings: TenantConfig['aiSettings'] = {
      provider,
      baseUrl: typeof body.baseUrl === 'string' ? body.baseUrl.trim() : config.aiSettings?.baseUrl,
      apiKey: nextApiKey || undefined,
      model: typeof body.model === 'string' ? body.model.trim() : config.aiSettings?.model,
    };

    const updated = db.updateTenantConfig({ aiSettings: nextSettings });
    const resolved = resolveLlmConfig(updated.aiSettings);
    const masked = maskApiKey(updated.aiSettings?.apiKey ?? resolved.apiKey);

    res.json({
      provider: updated.aiSettings?.provider ?? 'builtin',
      baseUrl: updated.aiSettings?.baseUrl ?? resolved.baseUrl,
      model: updated.aiSettings?.model ?? resolved.model,
      apiKeyMasked: masked,
      apiKey: masked,
      hasApiKey: Boolean(masked),
      configured: resolved.configured,
      source: resolved.source,
    });
  });

  router.get('/history', (req, res) => {
    const sessionId =
      typeof req.query.sessionId === 'string' && req.query.sessionId.trim()
        ? req.query.sessionId.trim()
        : 'global';
    const messages = db.listAiMessages(sessionId);
    res.json({ sessionId, messages });
  });

  router.delete('/history', (req, res) => {
    const sessionId =
      typeof req.query.sessionId === 'string' && req.query.sessionId.trim()
        ? req.query.sessionId.trim()
        : 'global';
    const deleted = db.clearAiMessages(sessionId);
    res.json({ sessionId, deleted });
  });

  router.post('/chat', async (req, res) => {
    const body = (req.body ?? {}) as {
      message?: string;
      sessionId?: string;
      focusedSystem?: SystemCode;
    };
    const message = typeof body.message === 'string' ? body.message.trim() : '';
    if (!message) {
      res.status(400).json({ error: 'message 不能为空' });
      return;
    }

    const sessionId =
      typeof body.sessionId === 'string' && body.sessionId.trim()
        ? body.sessionId.trim()
        : 'global';
    const focusedSystem =
      body.focusedSystem && body.focusedSystem in SYSTEM_MAP ? body.focusedSystem : undefined;

    const config = db.getTenantConfig();
    const activeSystems = config.selectedSystems;

    // Persist user message
    db.saveAiConversationMessage({
      sessionId,
      role: 'user',
      content: message,
      mode: config.aiSettings?.provider === 'openai_compatible' ? 'llm_openai_compatible' : 'builtin_live_data',
      activeSystems,
      focusedSystem,
    });

    // Always compute live-data grounded analysis for reliable action cards & fallback
    const localResult = runCrossSystemReasoning(db, message, activeSystems, focusedSystem);

    let finalContent = localResult.content;
    let finalReasoningSteps = localResult.reasoningSteps;
    let finalUsedTools = localResult.usedTools;
    let mode: AiMessage['mode'] = 'builtin_live_data';

    const llmConfig = resolveLlmConfig(config.aiSettings);
    if (llmConfig.configured) {
      const priorHistory = db
        .listAiMessages(sessionId)
        .slice(-7, -1)
        .map((m) => ({ role: m.role, content: m.content }));

      const llmRes = await runLlmWithTools(db, {
        systemPrompt: buildSystemPrompt(activeSystems, focusedSystem),
        userMessage: message,
        history: priorHistory,
        activeSystems,
        tenantSettings: config.aiSettings,
      });

      if (llmRes) {
        finalContent = llmRes.content;
        finalReasoningSteps =
          llmRes.reasoningSteps.length > 0 ? llmRes.reasoningSteps : localResult.reasoningSteps;
        finalUsedTools = Array.from(new Set([...llmRes.usedTools, ...localResult.usedTools]));
        mode = 'llm_openai_compatible';
      }
    }

    const assistantMsg = db.saveAiConversationMessage({
      sessionId,
      role: 'assistant',
      content: finalContent,
      mode,
      activeSystems,
      focusedSystem,
      reasoningSteps: finalReasoningSteps,
      actionCards: localResult.actionCards,
      usedTools: finalUsedTools,
    });

    res.json(assistantMsg);
  });

  router.post('/system-copilot', async (req, res) => {
    const body = (req.body ?? {}) as {
      systemCode?: string;
      prompt?: string;
      skillId?: string;
      sessionId?: string;
    };

    const rawCode = typeof body.systemCode === 'string' ? body.systemCode.trim().toUpperCase() : '';
    if (!rawCode || !(rawCode in SYSTEM_MAP)) {
      res.status(400).json({ error: `无效的 systemCode: ${body.systemCode ?? ''}` });
      return;
    }

    const systemCode = rawCode as SystemCode;
    const def = SYSTEM_MAP[systemCode];
    const skill = body.skillId ? def.aiSkills.find((s) => s.id === body.skillId) : undefined;
    const prompt =
      typeof body.prompt === 'string' && body.prompt.trim()
        ? body.prompt.trim()
        : skill?.prompt ?? `分析 ${systemCode} 当前状态与待处理风险`;

    const sessionId =
      typeof body.sessionId === 'string' && body.sessionId.trim()
        ? body.sessionId.trim()
        : `system-${systemCode}`;

    const config = db.getTenantConfig();
    const activeSystems = config.selectedSystems;

    db.saveAiConversationMessage({
      sessionId,
      role: 'user',
      content: prompt,
      mode: config.aiSettings?.provider === 'openai_compatible' ? 'llm_openai_compatible' : 'builtin_live_data',
      activeSystems,
      focusedSystem: systemCode,
    });

    const localResult = runSystemCopilot(db, systemCode, activeSystems, prompt, body.skillId);

    let finalContent = localResult.content;
    let finalReasoningSteps = localResult.reasoningSteps;
    let finalUsedTools = localResult.usedTools;
    let mode: AiMessage['mode'] = 'builtin_live_data';

    const llmConfig = resolveLlmConfig(config.aiSettings);
    if (llmConfig.configured && activeSystems.includes(systemCode)) {
      const llmRes = await runLlmWithTools(db, {
        systemPrompt: buildSystemPrompt(activeSystems, systemCode),
        userMessage: prompt,
        activeSystems,
        tenantSettings: config.aiSettings,
      });
      if (llmRes) {
        finalContent = llmRes.content;
        finalReasoningSteps =
          llmRes.reasoningSteps.length > 0 ? llmRes.reasoningSteps : localResult.reasoningSteps;
        finalUsedTools = Array.from(new Set([...llmRes.usedTools, ...localResult.usedTools]));
        mode = 'llm_openai_compatible';
      }
    }

    const assistantMsg = db.saveAiConversationMessage({
      sessionId,
      role: 'assistant',
      content: finalContent,
      mode,
      activeSystems,
      focusedSystem: systemCode,
      reasoningSteps: finalReasoningSteps,
      actionCards: localResult.actionCards,
      usedTools: finalUsedTools,
    });

    res.json(assistantMsg);
  });

  router.post('/actions/execute', (req, res) => {
    const body = (req.body ?? {}) as { card?: AiActionCard; actionCard?: AiActionCard };
    const card = body.card ?? body.actionCard;

    if (!card || typeof card !== 'object') {
      res.status(400).json({ success: false, result: '缺少 card / actionCard 参数' });
      return;
    }

    const outcome = executeActionCard(db, eventBus, card);
    res.status(outcome.success ? 200 : 400).json(outcome);
  });

  return router;
}
