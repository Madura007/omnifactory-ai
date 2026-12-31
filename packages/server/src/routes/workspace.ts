import { Router } from 'express';
import {
  PRESETS,
  SYSTEM_CODES,
  evaluateGovernance,
  getPresetById,
  type SystemCode,
} from '@omnifactory/shared';
import type { AppDatabase } from '../db/database.js';

function sanitizeSystemCodes(input: unknown): SystemCode[] {
  if (!Array.isArray(input)) return [];
  const valid = new Set<string>(SYSTEM_CODES);
  return Array.from(new Set(input.filter((c): c is SystemCode => typeof c === 'string' && valid.has(c))));
}

export function createWorkspaceRouter(db: AppDatabase): Router {
  const router = Router();

  router.get('/', (_req, res) => {
    const config = db.getTenantConfig();
    const governance = evaluateGovernance(config.selectedSystems);
    res.json({
      config: maskConfigKey(config),
      governance,
      presets: PRESETS,
      systemCount: config.selectedSystems.length,
    });
  });

  router.put('/', (req, res) => {
    const body = (req.body ?? {}) as {
      companyName?: string;
      activePresetId?: string | null;
      selectedSystems?: unknown;
    };

    const patch: Parameters<AppDatabase['updateTenantConfig']>[0] = {};
    if (typeof body.companyName === 'string' && body.companyName.trim()) {
      patch.companyName = body.companyName.trim();
    }
    if (body.activePresetId !== undefined) {
      patch.activePresetId = body.activePresetId;
    }
    if (body.selectedSystems !== undefined) {
      patch.selectedSystems = sanitizeSystemCodes(body.selectedSystems);
    }

    const updated = db.updateTenantConfig(patch);
    const governance = evaluateGovernance(updated.selectedSystems);
    res.json({
      config: maskConfigKey(updated),
      governance,
      presets: PRESETS,
      systemCount: updated.selectedSystems.length,
    });
  });

  router.post('/preset', (req, res) => {
    const presetId = String((req.body as { presetId?: string } | undefined)?.presetId ?? '');
    const preset = getPresetById(presetId);
    if (!preset) {
      res.status(404).json({ error: `未找到预设模板: ${presetId}` });
      return;
    }

    const updated = db.updateTenantConfig({
      activePresetId: preset.id,
      selectedSystems: [...preset.systems],
    });
    const governance = evaluateGovernance(updated.selectedSystems);
    res.json({
      preset,
      config: maskConfigKey(updated),
      governance,
      presets: PRESETS,
      systemCount: updated.selectedSystems.length,
    });
  });

  router.get('/governance', (_req, res) => {
    const config = db.getTenantConfig();
    const governance = evaluateGovernance(config.selectedSystems);
    res.json(governance);
  });

  return router;
}

function maskConfigKey<T extends { aiSettings?: { apiKey?: string; provider: 'builtin' | 'openai_compatible'; baseUrl?: string; model?: string } }>(
  config: T,
): T {
  if (!config.aiSettings?.apiKey) return config;
  return {
    ...config,
    aiSettings: {
      ...config.aiSettings,
      apiKey: 'sk-****',
    },
  };
}
