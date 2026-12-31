import type { AiReasoningStep, SystemCode, TenantConfig } from '@omnifactory/shared';
import type { AppConfig } from '../config/env.js';
import type { AppDatabase } from '../db/database.js';
import {
  AiGatewayError,
  callLlmThroughGateway,
  decryptStoredApiKey,
  type AiUsageStore,
} from './aiGateway.js';
import { wrapUntrustedData } from './promptGuard.js';
import { executeTool, getAvailableTools, toOpenAiTools } from './toolRegistry.js';

export interface ResolvedLlmConfig {
  configured: boolean;
  hasApiKey: boolean;
  provider: 'builtin' | 'openai_compatible';
  baseUrl: string;
  apiKey: string;
  model: string;
  source: 'tenant' | 'env' | 'none';
}

export interface LlmChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | null;
  tool_call_id?: string;
  tool_calls?: Array<{
    id: string;
    type: 'function';
    function: {
      name: string;
      arguments: string;
    };
  }>;
}

export interface LlmCompletionResult {
  content: string;
  usedTools: string[];
  reasoningSteps: AiReasoningStep[];
  model: string;
  degraded: boolean;
  degradeReason?: string;
}

const DEFAULT_MODEL = 'gpt-4o-mini';
const DEFAULT_BASE_URL = 'https://api.openai.com/v1';
const TOTAL_BUDGET_MS = 20_000;
const MAX_TOOL_TURNS = 3;

export function resolveLlmConfig(
  tenantSettings: TenantConfig['aiSettings'] | undefined,
  appConfig?: AppConfig,
): ResolvedLlmConfig {
  const encryptionKey = appConfig?.encryptionKey ?? '';
  const envApiKey = (process.env.OPENAI_API_KEY ?? '').trim();
  const envBaseUrl = (process.env.OPENAI_BASE_URL ?? '').trim() || DEFAULT_BASE_URL;
  const envModel = (process.env.OPENAI_MODEL ?? '').trim() || DEFAULT_MODEL;

  if (tenantSettings?.provider === 'builtin') {
    return {
      configured: false,
      hasApiKey: Boolean(tenantSettings.apiKey || tenantSettings.hasApiKey),
      provider: 'builtin',
      baseUrl: tenantSettings.baseUrl?.trim() || envBaseUrl,
      apiKey: '',
      model: tenantSettings.model?.trim() || envModel,
      source: 'none',
    };
  }

  if (tenantSettings?.provider === 'openai_compatible') {
    const tenantKey = decryptStoredApiKey(tenantSettings.apiKey, encryptionKey);
    const apiKey = tenantKey || envApiKey;
    const baseUrl = (tenantSettings.baseUrl?.trim() || envBaseUrl).replace(/\/+$/, '');
    const model = tenantSettings.model?.trim() || envModel;
    return {
      configured: Boolean(apiKey && baseUrl),
      hasApiKey: Boolean(apiKey),
      provider: 'openai_compatible',
      baseUrl,
      apiKey,
      model,
      source: tenantKey ? 'tenant' : apiKey ? 'env' : 'none',
    };
  }

  if (envApiKey) {
    return {
      configured: true,
      hasApiKey: true,
      provider: 'openai_compatible',
      baseUrl: envBaseUrl.replace(/\/+$/, ''),
      apiKey: envApiKey,
      model: envModel,
      source: 'env',
    };
  }

  return {
    configured: false,
    hasApiKey: false,
    provider: 'builtin',
    baseUrl: envBaseUrl.replace(/\/+$/, ''),
    apiKey: '',
    model: envModel,
    source: 'none',
  };
}

interface OpenAiResponsePayload {
  choices?: Array<{
    message?: {
      role?: string;
      content?: string | null;
      tool_calls?: Array<{
        id: string;
        type: 'function';
        function: {
          name: string;
          arguments: string;
        };
      }>;
    };
  }>;
}

export interface RunLlmParams {
  systemPrompt: string;
  userMessage: string;
  history?: Array<{ role: 'user' | 'assistant'; content: string }>;
  activeSystems: SystemCode[];
  tenantId?: string;
  userId?: string;
  tenantSettings?: TenantConfig['aiSettings'];
  appConfig: AppConfig;
  byokFlagEnabled: boolean;
  excludeDemo: boolean;
  usageStore?: AiUsageStore;
  totalBudgetMs?: number;
}

export async function runLlmWithTools(
  db: AppDatabase,
  params: RunLlmParams,
): Promise<{ result: LlmCompletionResult | null; degradeReason?: string }> {
  if (!params.byokFlagEnabled) {
    return { result: null, degradeReason: 'byok_disabled' };
  }

  const config = resolveLlmConfig(params.tenantSettings, params.appConfig);
  if (!config.configured || !config.apiKey) {
    return { result: null, degradeReason: 'llm_unconfigured' };
  }

  const enabledTools = getAvailableTools(params.activeSystems);
  const openAiTools = toOpenAiTools(enabledTools);
  const deadline = Date.now() + Math.min(params.totalBudgetMs ?? TOTAL_BUDGET_MS, TOTAL_BUDGET_MS);

  const messages: LlmChatMessage[] = [
    { role: 'system', content: params.systemPrompt },
    ...(params.history ?? []).slice(-6).map((h) => ({ role: h.role, content: h.content })),
    { role: 'user', content: params.userMessage },
  ];

  const usedTools: string[] = [];
  const reasoningSteps: AiReasoningStep[] = [];
  let stepCounter = 1;

  for (let turn = 0; turn < MAX_TOOL_TURNS; turn++) {
    const remainingBudgetMs = deadline - Date.now();
    if (remainingBudgetMs < 500) {
      return { result: null, degradeReason: 'timeout' };
    }

    let payload: OpenAiResponsePayload;
    try {
      const gwRes = await callLlmThroughGateway({
        config: params.appConfig,
        byokFlagEnabled: params.byokFlagEnabled,
        tenantId: params.tenantId ?? 'default',
        userId: params.userId,
        baseUrl: config.baseUrl,
        apiKey: config.apiKey,
        model: config.model,
        body: {
          messages,
          temperature: 0.2,
          ...(openAiTools.length > 0 ? { tools: openAiTools, tool_choice: 'auto' } : {}),
        },
        remainingBudgetMs,
        usageStore: params.usageStore,
      });
      payload = gwRes.json as OpenAiResponsePayload;
    } catch (err) {
      const reason = err instanceof AiGatewayError ? err.degradeReason : 'network_error';
      return { result: null, degradeReason: reason };
    }

    const assistantMsg = payload.choices?.[0]?.message;
    if (!assistantMsg) {
      return { result: null, degradeReason: 'empty_response' };
    }

    const toolCalls = assistantMsg.tool_calls;
    if (!toolCalls || toolCalls.length === 0) {
      const content = (assistantMsg.content ?? '').trim();
      if (!content) return { result: null, degradeReason: 'empty_response' };
      return {
        result: {
          content,
          usedTools: Array.from(new Set(usedTools)),
          reasoningSteps,
          model: config.model,
          degraded: false,
        },
      };
    }

    messages.push({
      role: 'assistant',
      content: assistantMsg.content ?? null,
      tool_calls: toolCalls,
    });

    for (const tc of toolCalls.slice(0, 6)) {
      const toolName = tc.function.name;
      let parsedArgs: Record<string, unknown>;
      try {
        parsedArgs = tc.function.arguments ? JSON.parse(tc.function.arguments) : {};
      } catch {
        parsedArgs = {};
      }

      const toolRes = executeTool(db, toolName, parsedArgs, params.activeSystems, {
        projectForLlm: true,
        excludeDemo: params.excludeDemo,
      });
      usedTools.push(toolName);
      reasoningSteps.push({
        step: stepCounter++,
        system: toolRes.system === 'GOVERNANCE' ? 'ORCHESTRATOR' : toolRes.system,
        action: `调用工具 ${toolName}`,
        finding: toolRes.summary,
        evidenceCount: toolRes.count,
      });

      messages.push({
        role: 'tool',
        tool_call_id: tc.id,
        content: wrapUntrustedData(toolName, toolRes),
      });
    }
  }

  return { result: null, degradeReason: 'max_tool_turns_exceeded' };
}
