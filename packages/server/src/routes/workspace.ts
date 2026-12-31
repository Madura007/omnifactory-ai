import { Router } from 'express';
import {
  PRESETS,
  SYSTEM_CODES,
  evaluateGovernance,
  getPresetById,
  type SystemCode,
  type TenantConfig,
} from '@omnifactory/shared';
import type { AppDatabase } from '../db/database.js';
import { requirePermission } from '../middleware/authMiddleware.js';
import { AppError } from '../middleware/errorHandler.js';
import { recordRequestAudit } from '../services/auditService.js';

function sanitizeSystemCodes(input: unknown): SystemCode[] {
  if (!Array.isArray(input)) return [];
  const valid = new Set<string>(SYSTEM_CODES);
  return Array.from(
    new Set(input.filter((c): c is SystemCode => typeof c === 'string' && valid.has(c))),
  );
}

function sanitizeTenantConfig(config: TenantConfig): TenantConfig {
  if (!config.aiSettings) return config;
  const hasApiKey = Boolean(config.aiSettings.apiKey || config.aiSettings.hasApiKey);
  return {
    ...config,
    aiSettings: {
      provider: config.aiSettings.provider,
      baseUrl: config.aiSettings.baseUrl,
      model: config.aiSettings.model,
      hasApiKey,
    },
  };
}

export function createWorkspaceRouter(db: AppDatabase): Router {
  const router = Router();

  router.get('/', requirePermission('workspace:read'), (req, res) => {
    const config = db.getTenantConfig(req.auth?.tenantId ?? 'default');
    const governance = evaluateGovernance(config.selectedSystems);
    res.json({
      config: sanitizeTenantConfig(config),
      governance,
      presets: PRESETS,
      systemCount: config.selectedSystems.length,
    });
  });

  router.put('/', requirePermission('workspace:write'), (req, res) => {
    const tenantId = req.auth?.tenantId ?? 'default';
    const before = db.getTenantConfig(tenantId);
    const body = (req.body ?? {}) as {
      companyName?: string;
      activePresetId?: string | null;
      selectedSystems?: unknown;
    };

    const patch: Parameters<AppDatabase['updateTenantConfig']>[0] = {};
    if (typeof body.companyName === 'string' && body.companyName.trim()) {
      patch.companyName = body.companyName.trim().slice(0, 100);
    }
    if (body.activePresetId !== undefined) {
      patch.activePresetId = body.activePresetId;
    }
    if (body.selectedSystems !== undefined) {
      patch.selectedSystems = sanitizeSystemCodes(body.selectedSystems);
    }

    const updated = db.updateTenantConfig(patch, tenantId);
    recordRequestAudit(db, req, {
      action: 'workspace.update',
      resourceType: 'workspace',
      resourceId: tenantId,
      beforeSummary: {
        companyName: before.companyName,
        activePresetId: before.activePresetId,
        selectedSystems: before.selectedSystems,
      },
      afterSummary: {
        companyName: updated.companyName,
        activePresetId: updated.activePresetId,
        selectedSystems: updated.selectedSystems,
      },
      result: 'success',
    });

    const governance = evaluateGovernance(updated.selectedSystems);
    res.json({
      config: sanitizeTenantConfig(updated),
      governance,
      presets: PRESETS,
      systemCount: updated.selectedSystems.length,
    });
  });

  router.post('/preset', requirePermission('workspace:preset'), (req, res, next) => {
    try {
      const tenantId = req.auth?.tenantId ?? 'default';
      const presetId = String((req.body as { presetId?: string } | undefined)?.presetId ?? '');
      const preset = getPresetById(presetId);
      if (!preset) {
        throw new AppError(404, 'PRESET_NOT_FOUND', `未找到预设模板: ${presetId}`);
      }

      const before = db.getTenantConfig(tenantId);
      const updated = db.updateTenantConfig(
        {
          activePresetId: preset.id,
          selectedSystems: [...preset.systems],
        },
        tenantId,
      );

      recordRequestAudit(db, req, {
        action: 'workspace.apply_preset',
        resourceType: 'workspace',
        resourceId: preset.id,
        beforeSummary: { activePresetId: before.activePresetId, count: before.selectedSystems.length },
        afterSummary: { activePresetId: updated.activePresetId, count: updated.selectedSystems.length },
        result: 'success',
      });

      const governance = evaluateGovernance(updated.selectedSystems);
      res.json({
        preset,
        config: sanitizeTenantConfig(updated),
        governance,
        presets: PRESETS,
        systemCount: updated.selectedSystems.length,
      });
    } catch (err) {
      next(err);
    }
  });

  router.get('/governance', requirePermission('workspace:read'), (req, res) => {
    const config = db.getTenantConfig(req.auth?.tenantId ?? 'default');
    const governance = evaluateGovernance(config.selectedSystems);
    res.json(governance);
  });

  return router;
}
