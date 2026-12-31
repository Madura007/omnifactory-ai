import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  SYSTEM_CODES,
  SYSTEMS,
  SYSTEM_MAP,
  PRESETS,
  PRESET_MAP,
  SOT_DOMAIN_DEFS,
  evaluateGovernance,
  calculateCommercialQuote,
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

  it('achieves zero fallback conflicts and Flagship discount for FULL_SUITE', () => {
    const full = PRESET_MAP.FULL_SUITE;
    assert.equal(full.systems.length, 16);

    const report = evaluateGovernance(full.systems);
    assert.equal(report.sotRules.every((r) => !r.isFallback && r.activeOwner === r.primaryOwner), true);
    assert.equal(report.links.every((l) => l.status === 'active'), true);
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

  it('triggers critical and warning dependency rules accurately', () => {
    const wcsOnly = evaluateGovernance(['WCS']);
    assert.ok(wcsOnly.warnings.some((w) => w.code === 'WCS_WITHOUT_WMS' && w.severity === 'critical'));

    const limsOnly = evaluateGovernance(['LIMS']);
    assert.ok(limsOnly.warnings.some((w) => w.code === 'LIMS_WITHOUT_QMS' && w.severity === 'warning'));

    const apsWithoutMes = evaluateGovernance(['ERP', 'APS']);
    assert.ok(apsWithoutMes.warnings.some((w) => w.code === 'APS_WITHOUT_MES' && w.severity === 'warning'));

    const sixWithoutMdm = evaluateGovernance(['ERP', 'MES', 'WMS', 'QMS', 'APS', 'SRM']);
    assert.ok(sixWithoutMdm.warnings.some((w) => w.code === 'MISSING_MDM_MULTI_SYSTEM'));

    const starterQuote = calculateCommercialQuote(['ERP', 'MES']);
    assert.equal(starterQuote.tier, 'Starter');
    assert.equal(starterQuote.bundleDiscountPct, 0);
    assert.equal(starterQuote.aiMeshIncluded, false);

    const emptyReport = evaluateGovernance([]);
    assert.ok(emptyReport.warnings.some((w) => w.code === 'EMPTY_SELECTION' && w.severity === 'critical'));
    assert.equal(emptyReport.maturityScore, 0);
  });
});
