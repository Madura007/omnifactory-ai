import type { AiReasoningStep, SystemCode, TenantConfig } from '@omnifactory/shared';
import type { AppDatabase } from '../db/database.js';
import { executeTool, getAvailableTools, toOpenAiTools } from './toolRegistry.js';

export interface ResolvedLlmConfig {
  configured: boolean;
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
}

const DEFAULT_MODEL = 'gpt-4o-mini';
const DEFAULT_BASE_URL = 'https://api.openai.com/v1';
const DEFAULT_TIMEOUT_MS = 15_000;
const MAX_TOOL_TURNS = 5;

export function maskApiKey(apiKey?: string): string {
  if (!apiKey || !apiKey.trim()) return '';
  return 'sk-****';
}

export function isMaskedApiKeyPlaceholder(apiKey?: string): boolean {
  if (!apiKey) return false;
  return apiKey.includes('****') || apiKey.trim() === 'sk-';
}

export function resolveLlmConfig(tenantSettings?: TenantConfig['aiSettings']): ResolvedLlmConfig {
  const envApiKey = (process.env.OPENAI_API_KEY ?? '').trim();
  const envBaseUrl = (process.env.OPENAI_BASE_URL ?? '').trim() || DEFAULT_BASE_URL;
  const envModel = (process.env.OPENAI_MODEL ?? '').trim() || DEFAULT_MODEL;

  // Respect explicit builtin selection in tenant config
  if (tenantSettings?.provider === 'builtin') {
    return {
      configured: false,
      provider: 'builtin',
      baseUrl: tenantSettings.baseUrl?.trim() || envBaseUrl,
      apiKey: '',
      model: tenantSettings.model?.trim() || envModel,
      source: 'none',
    };
  }

  // Tenant OpenAI-compatible BYOK settings
  if (tenantSettings?.provider === 'openai_compatible') {
    const apiKey = tenantSettings.apiKey?.trim() || envApiKey;
    const baseUrl = tenantSettings.baseUrl?.trim() || envBaseUrl;
    const model = tenantSettings.model?.trim() || envModel;
    if (apiKey && baseUrl) {
      return {
        configured: true,
        provider: 'openai_compatible',
        baseUrl: baseUrl.replace(/\/+$/, ''),
        apiKey,
        model,
        source: tenantSettings.apiKey?.trim() ? 'tenant' : 'env',
      };
    }
    return {
      configured: false,
      provider: 'openai_compatible',
      baseUrl: baseUrl.replace(/\/+$/, ''),
      apiKey: '',
      model,
      source: 'none',
    };
  }

  // Fallback to env vars when tenant settings not explicitly configured
  if (envApiKey) {
    return {
      configured: true,
      provider: 'openai_compatible',
      baseUrl: envBaseUrl.replace(/\/+$/, ''),
      apiKey: envApiKey,
      model: envModel,
      source: 'env',
    };
  }

  return {
    configured: false,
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

async function fetchChatCompletion(
  config: ResolvedLlmConfig,
  messages: LlmChatMessage[],
  tools: ReturnType<typeof toOpenAiTools>,
  timeoutMs: number,
): Promise<OpenAiResponsePayload | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const endpoint = config.baseUrl.endsWith('/chat/completions')
      ? config.baseUrl
      : `${config.baseUrl}/chat/completions`;

    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${config.apiKey}`,
      },
      body: JSON.stringify({
        model: config.model,
        messages,
        temperature: 0.2,
        ...(tools.length > 0 ? { tools, tool_choice: 'auto' } : {}),
      }),
      signal: controller.signal,
    });

    if (!response.ok) {
      return null;
    }

    const json = (await response.json()) as OpenAiResponsePayload;
    if (!json || !Array.isArray(json.choices) || json.choices.length === 0) {
      return null;
    }
    return json;
  } catch {
    // Graceful fallback: never leak apiKey or crash UX on network/timeout/invalid key errors
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function runLlmWithTools(
  db: AppDatabase,
  params: {
    systemPrompt: string;
    userMessage: string;
    history?: Array<{ role: 'user' | 'assistant'; content: string }>;
    activeSystems: SystemCode[];
    tenantSettings?: TenantConfig['aiSettings'];
    timeoutMs?: number;
  },
): Promise<LlmCompletionResult | null> {
  const config = resolveLlmConfig(params.tenantSettings);
  if (!config.configured || !config.apiKey) {
    return null;
  }

  const enabledTools = getAvailableTools(params.activeSystems);
  const openAiTools = toOpenAiTools(enabledTools);
  const timeoutMs = params.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  const messages: LlmChatMessage[] = [
    { role: 'system', content: params.systemPrompt },
    ...(params.history ?? []).slice(-6).map((h) => ({ role: h.role, content: h.content })),
    { role: 'user', content: params.userMessage },
  ];

  const usedTools: string[] = [];
  const reasoningSteps: AiReasoningStep[] = [];
  let stepCounter = 1;

  for (let turn = 0; turn < MAX_TOOL_TURNS; turn++) {
    const completion = await fetchChatCompletion(config, messages, openAiTools, timeoutMs);
    if (!completion) {
      return null;
    }

    const assistantMsg = completion.choices?.[0]?.message;
    if (!assistantMsg) {
      return null;
    }

    const toolCalls = assistantMsg.tool_calls;
    if (!toolCalls || toolCalls.length === 0) {
      const content = (assistantMsg.content ?? '').trim();
      if (!content) return null;
      return {
        content,
        usedTools: Array.from(new Set(usedTools)),
        reasoningSteps,
        model: config.model,
      };
    }

    messages.push({
      role: 'assistant',
      content: assistantMsg.content ?? null,
      tool_calls: toolCalls,
    });

    for (const tc of toolCalls) {
      const toolName = tc.function.name;
      let parsedArgs: Record<string, unknown> = {};
      try {
        parsedArgs = tc.function.arguments ? JSON.parse(tc.function.arguments) : {};
      } catch {
        parsedArgs = {};
      }

      const result = executeTool(db, toolName, parsedArgs, params.activeSystems);
      usedTools.push(toolName);
      reasoningSteps.push({
        step: stepCounter++,
        system: result.system === 'GOVERNANCE' ? 'ORCHESTRATOR' : result.system,
        action: `调用工具 ${toolName}`,
        finding: result.summary,
        evidenceCount: result.count,
      });

      messages.push({
        role: 'tool',
        tool_call_id: tc.id,
        content: JSON.stringify(result),
      });
    }
  }

  return null;
}
