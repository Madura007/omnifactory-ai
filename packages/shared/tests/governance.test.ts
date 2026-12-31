import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  SYSTEM_CODES,
  SYSTEMS,
  SYSTEM_MAP,
  PRESETS,
  PRESET_MAP,
  SOT_DOMAIN_DEFS,
  ALL_PERMISSIONS,
  ROLE_PERMISSIONS,
  ROLE_LABELS,
  hasPermission,
  canApproveRisk,
  evaluateGovernance,
  calculateCommercialQuote,
  type SystemCode,
  type UserRole,
} from '../src/index.js';

describe('@omnifactory/shared catalog and governance', () => {
  it('contains all 16 systems with complete metadata and 3 AI skills each', () => {
    assert.equal(SYSTEM_CODES.length, 16);
    assert.equal(SYSTEMS.length, 16);

    for (const code of SYSTEM_CODES) {
      const def = SYSTEM_MAP[code];
      assert.ok(def, `Missing system definition for ${code}`);
      assert.ok(def.name.length > 0, `Missing name for ${code}`);
      assert.ok(def.tagline.length > 0, `Missing tagline for ${code}`);
      assert.ok(def.workflowSteps.length >= 4, `Expected >=4 workflowSteps for ${code}`);
      assert.ok(def.primaryKeys.length >= 2, `Expected >=2 primaryKeys for ${code}`);
      assert.equal(def.aiSkills.length, 3, `Expected 3 AI skills for ${code}`);
      assert.ok(def.annualBasePriceCny > 0 && def.annualBasePriceUsd > 0);
      assert.ok(def.implementationDays > 0);
    }
  });

  it('contains all 9 presets and every preset resolves to valid systems', () => {
    const expectedIds = [
      'MTS',
      'MTO',
      'ATO',
      'ETO',
      'PROCESS_BATCH',
      'MULTI_PLANT',
      'STAGE_PILOT',
      'STAGE_SINGLE_PLANT',
      'FULL_SUITE',
    ];
    assert.equal(PRESETS.length, 9);

    for (const id of expectedIds) {
      const preset = PRESET_MAP[id];
      assert.ok(preset, `Missing preset ${id}`);
      assert.ok(SYSTEM_MAP[preset.orderEntryPoint], `Invalid orderEntryPoint for ${id}`);
      assert.ok(preset.systems.length > 0, `Preset ${id} has no systems`);
      for (const code of preset.systems) {
        assert.ok(SYSTEM_MAP[code], `Preset ${id} references unknown system ${code}`);
      }
      const report = evaluateGovernance(preset.systems);
      assert.equal(report.sotRules.length, SOT_DOMAIN_DEFS.length);
      assert.ok(report.maturityScore > 0 && report.maturityScore <= 100);
    }
  });

  it('triggers ERP fallback ownership under STAGE_PILOT preset', () => {
    const pilot = PRESET_MAP.STAGE_PILOT;
    const report = evaluateGovernance(pilot.systems);

    assert.equal(report.sotRules.length, SOT_DOMAIN_DEFS.length);
    const byDomain = Object.fromEntries(report.sotRules.map((r) => [r.domainId, r]));

    // Primary systems present
    assert.equal(byDomain.shopfloor_execution.activeOwner, 'MES');
    assert.equal(byDomain.shopfloor_execution.isFallback, false);
    assert.equal(byDomain.inventory_location.activeOwner, 'WMS');
    assert.equal(byDomain.quality_release.activeOwner, 'QMS');

    // ERP fallback domains when MDM/PLM/OMS/APS/SRM/TMS absent
    assert.equal(byDomain.master_data.activeOwner, 'ERP');
    assert.equal(byDomain.master_data.isFallback, true);
    assert.equal(byDomain.bom_engineering.activeOwner, 'ERP');
    assert.equal(byDomain.bom_engineering.isFallback, true);
    assert.equal(byDomain.sales_order.activeOwner, 'ERP');
    assert.equal(byDomain.sales_order.isFallback, true);
    assert.equal(byDomain.finite_scheduling.activeOwner, 'ERP');
    assert.equal(byDomain.finite_scheduling.isFallback, true);
    assert.equal(byDomain.procurement.activeOwner, 'ERP');
    assert.equal(byDomain.procurement.isFallback, true);

    assert.ok(report.warnings.some((w) => w.code === 'FALLBACK_OWNERSHIP_ACTIVE'));
    assert.equal(report.quote.tier, 'Growth');
    assert.equal(report.quote.bundleDiscountPct, 10);
    assert.equal(report.quote.aiMeshIncluded, true);
  });

  it('evaluates every SOT domain fallback chain accurately when primary is absent', () => {
    for (const domain of SOT_DOMAIN_DEFS) {
      // With only primary present
      const primaryReport = evaluateGovernance([domain.primaryOwner]);
      const primaryRule = primaryReport.sotRules.find((r) => r.domainId === domain.domainId)!;
      assert.equal(primaryRule.activeOwner, domain.primaryOwner);
      assert.equal(primaryRule.isFallback, false);

      // With each fallback present (and earlier candidates excluded)
      for (let i = 0; i < domain.fallbackOrder.length; i++) {
        const candidate = domain.fallbackOrder[i];
        const fallbackReport = evaluateGovernance([candidate]);
        const fallbackRule = fallbackReport.sotRules.find((r) => r.domainId === domain.domainId)!;
        assert.equal(fallbackRule.activeOwner, candidate);
        assert.equal(fallbackRule.isFallback, true);
      }

      // When neither primary nor any fallback is present -> MANUAL
      const excluded = new Set<SystemCode>([domain.primaryOwner, ...domain.fallbackOrder]);
      const unrelated = SYSTEM_CODES.find((c) => !excluded.has(c))!;
      const manualReport = evaluateGovernance([unrelated]);
      const manualRule = manualReport.sotRules.find((r) => r.domainId === domain.domainId)!;
      assert.equal(manualRule.activeOwner, 'MANUAL');
      assert.equal(manualRule.isFallback, true);
    }
  });

  it('achieves zero fallback conflicts and Flagship discount for FULL_SUITE', () => {
    const full = PRESET_MAP.FULL_SUITE;
    assert.equal(full.systems.length, 16);

    const report = evaluateGovernance(full.systems);
    assert.equal(
      report.sotRules.every((r) => !r.isFallback && r.activeOwner === r.primaryOwner),
      true,
    );
    assert.equal(
      report.links.every((l) => l.status === 'active'),
      true,
    );
    assert.equal(
      report.warnings.filter((w) => w.severity === 'critical' || w.severity === 'warning').length,
      0,
    );
    assert.equal(report.quote.tier, 'Flagship');
    assert.equal(report.quote.bundleDiscountPct, 25);
    assert.equal(report.quote.aiMeshIncluded, true);
    assert.equal(report.maturityScore, 100);
    assert.ok(report.antiDoublePostingRules.length >= 5);
  });

  it('deduplicates repeated codes and ignores invalid system codes safely', () => {
    const dirty = ['ERP', 'ERP', 'MES', 'INVALID' as SystemCode, 'WMS', 'MES'];
    const clean = ['ERP', 'MES', 'WMS'] as SystemCode[];

    const dirtyReport = evaluateGovernance(dirty);
    const cleanReport = evaluateGovernance(clean);

    assert.deepEqual(dirtyReport.selectedSystems, clean);
    assert.deepEqual(dirtyReport.quote, cleanReport.quote);
    assert.equal(dirtyReport.maturityScore, cleanReport.maturityScore);

    const allInvalidQuote = calculateCommercialQuote(['FOO' as SystemCode, 'BAR' as SystemCode]);
    assert.equal(allInvalidQuote.systemCount, 0);
    assert.equal(allInvalidQuote.finalAnnualCny, 0);
    assert.equal(allInvalidQuote.estimatedDays, 0);
  });

  it('computes all 4 commercial quote tiers cleanly', () => {
    const starter = calculateCommercialQuote(['ERP', 'MES']);
    assert.equal(starter.tier, 'Starter');
    assert.equal(starter.bundleDiscountPct, 0);
    assert.equal(starter.aiMeshIncluded, false);

    const growth = calculateCommercialQuote(['ERP', 'MES', 'WMS', 'QMS']);
    assert.equal(growth.tier, 'Growth');
    assert.equal(growth.bundleDiscountPct, 10);
    assert.equal(growth.aiMeshIncluded, true);

    const enterprise = calculateCommercialQuote([
      'ERP',
      'MES',
      'WMS',
      'QMS',
      'APS',
      'SRM',
      'MDM',
    ]);
    assert.equal(enterprise.tier, 'Enterprise');
    assert.equal(enterprise.bundleDiscountPct, 18);
    assert.equal(enterprise.aiMeshIncluded, true);

    const flagship = calculateCommercialQuote(SYSTEM_CODES.slice(0, 12));
    assert.equal(flagship.tier, 'Flagship');
    assert.equal(flagship.bundleDiscountPct, 25);
    assert.equal(flagship.aiMeshIncluded, true);
  });

  it('triggers critical and warning dependency rules accurately', () => {
    const wcsOnly = evaluateGovernance(['WCS']);
    assert.ok(
      wcsOnly.warnings.some((w) => w.code === 'WCS_WITHOUT_WMS' && w.severity === 'critical'),
    );

    const limsOnly = evaluateGovernance(['LIMS']);
    assert.ok(
      limsOnly.warnings.some((w) => w.code === 'LIMS_WITHOUT_QMS' && w.severity === 'warning'),
    );

    const apsWithoutMes = evaluateGovernance(['ERP', 'APS']);
    assert.ok(
      apsWithoutMes.warnings.some((w) => w.code === 'APS_WITHOUT_MES' && w.severity === 'warning'),
    );

    const scadaOnly = evaluateGovernance(['SCADA']);
    assert.ok(
      scadaOnly.warnings.some((w) => w.code === 'SCADA_ISOLATED' && w.severity === 'warning'),
    );

    const omsOnly = evaluateGovernance(['OMS']);
    assert.ok(
      omsOnly.warnings.some((w) => w.code === 'OMS_WITHOUT_FULFILLMENT' && w.severity === 'warning'),
    );

    const tmsOnly = evaluateGovernance(['TMS']);
    assert.ok(
      tmsOnly.warnings.some(
        (w) => w.code === 'TMS_WITHOUT_DISPATCH_SOURCE' && w.severity === 'warning',
      ),
    );

    const sixWithoutMdm = evaluateGovernance(['ERP', 'MES', 'WMS', 'QMS', 'APS', 'SRM']);
    assert.ok(sixWithoutMdm.warnings.some((w) => w.code === 'MISSING_MDM_MULTI_SYSTEM'));

    const threeWithoutErp = evaluateGovernance(['MES', 'WMS', 'QMS']);
    assert.ok(threeWithoutErp.warnings.some((w) => w.code === 'MISSING_ERP_BACKBONE'));

    const emptyReport = evaluateGovernance([]);
    assert.ok(
      emptyReport.warnings.some((w) => w.code === 'EMPTY_SELECTION' && w.severity === 'critical'),
    );
    assert.equal(emptyReport.maturityScore, 0);
  });

  it('enforces ROLE_PERMISSIONS invariants across all 4 RBAC roles', () => {
    const roles: UserRole[] = ['admin', 'planner', 'supervisor', 'viewer'];
    const validSet = new Set<string>(ALL_PERMISSIONS);

    for (const role of roles) {
      assert.ok(ROLE_LABELS[role].length > 0, `Missing label for role ${role}`);
      const perms = ROLE_PERMISSIONS[role];
      assert.ok(perms.length > 0, `Empty permissions for role ${role}`);
      assert.equal(new Set(perms).size, perms.length, `Duplicate permissions in role ${role}`);
      for (const perm of perms) {
        assert.ok(validSet.has(perm), `Unknown permission ${perm} in role ${role}`);
      }
      assert.equal(hasPermission(role, 'workspace:read'), true);
      assert.equal(hasPermission(role, 'nonexistent:perm'), false);
    }

    // Admin has every permission
    assert.equal(ROLE_PERMISSIONS.admin.length, ALL_PERMISSIONS.length);

    // High-risk approval restricted to admin only
    assert.equal(canApproveRisk('admin', 'high'), true);
    assert.equal(canApproveRisk('planner', 'high'), false);
    assert.equal(canApproveRisk('supervisor', 'high'), false);
    assert.equal(canApproveRisk('viewer', 'high'), false);

    // Low/medium approval allowed for admin, planner, supervisor; denied for viewer
    assert.equal(canApproveRisk('planner', 'low'), true);
    assert.equal(canApproveRisk('supervisor', 'medium'), true);
    assert.equal(canApproveRisk('viewer', 'low'), false);

    // Admin-only governance permissions
    for (const role of ['planner', 'supervisor', 'viewer'] as UserRole[]) {
      assert.equal(hasPermission(role, 'admin:users'), false);
      assert.equal(hasPermission(role, 'admin:audit'), false);
      assert.equal(hasPermission(role, 'admin:flags'), false);
      assert.equal(hasPermission(role, 'admin:service_accounts'), false);
      assert.equal(hasPermission(role, 'ai:settings'), false);
    }

    // Viewer cannot mutate records or rollback imports
    assert.equal(hasPermission('viewer', 'systems:write'), false);
    assert.equal(hasPermission('viewer', 'systems:delete'), false);
    assert.equal(hasPermission('viewer', 'imports:commit'), false);
    assert.equal(hasPermission('viewer', 'integration:emit'), false);
  });
});
