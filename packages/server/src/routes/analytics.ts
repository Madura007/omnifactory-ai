import { Router } from 'express';
import {
  SYSTEM_MAP,
  evaluateGovernance,
  getPresetById,
  type GovernanceReport,
  type TenantConfig,
} from '@omnifactory/shared';
import type { AppDatabase } from '../db/database.js';
import { computeKpis, getKpiDrilldown } from '../services/kpi.js';

function buildBlueprintMarkdown(config: TenantConfig, governance: GovernanceReport): string {
  const presetName = config.activePresetId
    ? getPresetById(config.activePresetId)?.name ?? config.activePresetId
    : '自定义组合';

  const systemRows = governance.selectedSystems
    .map((code) => {
      const def = SYSTEM_MAP[code];
      return `| **${def.code}** | ${def.name} | ${def.tagline} | ¥${def.annualBasePriceCny.toLocaleString()} | ${def.implementationDays}天 |`;
    })
    .join('\n');

  const sotRows = governance.sotRules
    .map((r) => {
      const status = r.isFallback ? `兜底托管 (${r.activeOwner})` : `主源归属 (${r.activeOwner})`;
      return `| ${r.domainName} | ${r.primaryOwner} | ${status} | ${r.boundaryNote} |`;
    })
    .join('\n');

  const warningLines =
    governance.warnings.length > 0
      ? governance.warnings.map((w) => `- **[${w.severity.toUpperCase()}]** ${w.message}`).join('\n')
      : '- 当前组合零依赖冲突，架构健康度极佳。';

  const antiDoubleLines = governance.antiDoublePostingRules.map((r) => `- ${r}`).join('\n');

  return `# OmniFactory AI 商业化蓝图与实施提案

- **客户名称**: ${config.companyName}
- **当前方案**: ${presetName} (${governance.selectedSystems.length}/16 套系统)
- **方案层级**: ${governance.quote.tier}
- **架构成熟度评分**: ${governance.maturityScore} / 100
- **生成时间**: ${new Date().toISOString()}

---

## 一、商业报价汇总

| 指标 | 数值 |
| :--- | :--- |
| 启用系统数 | ${governance.quote.systemCount} 套 |
| 列表年费（CNY / USD） | ¥${governance.quote.annualLicenseCny.toLocaleString()} / $${governance.quote.annualLicenseUsd.toLocaleString()} |
| 组合打包折扣 | ${governance.quote.bundleDiscountPct}% |
| **折后年费（CNY / USD）** | **¥${governance.quote.finalAnnualCny.toLocaleString()} / $${governance.quote.finalAnnualUsd.toLocaleString()}** |
| AI 跨系统协同中枢 | ${governance.quote.aiMeshIncluded ? '已包含（按启用范围动态挂载工具）' : '可选增购'} |
| 预计实施周期（并行波次） | ${governance.quote.estimatedDays} 天 |

---

## 二、启用系统清单

| 编码 | 系统名称 | 核心定位 | 参考单模块年费 | 单模块实施期 |
| :--- | :--- | :--- | :--- | :--- |
${systemRows}

---

## 三、Source-of-Truth（唯一事实源）与防多头治理矩阵

| 业务数据域 | 理想主源 | 当前生效主源 | 治理边界说明 |
| :--- | :--- | :--- | :--- |
${sotRows}

### 依赖风险与架构提示
${warningLines}

### 防重复过账与幂等治理铁律
${antiDoubleLines}

---

## 四、四阶段落地路线图与六项验收门禁

1. **阶段一 · 主数据与蓝图定界**：完成编码查重、确定主源归属表与接口契约。
2. **阶段二 · 核心主干与执行贯通**：打通计划/工单/库位/检验主流程并上线幂等事件总线。
3. **阶段三 · 自动化与跨系统 AI 赋能**：接入 SCADA/WCS/LIMS 与实时推理 AI 指挥中心。
4. **阶段四 · 指标治理与持续运营**：校验 6 大核心 KPI 钻取口径并移交运维手册。

**验收门禁**: (1) 主数据唯一编码对齐 (2) 幂等防重复扣账演练通过 (3) 批次正反向追溯秒级穿透 (4) 质量冻结/放行门禁刚性生效 (5) 6大 KPI 口径可下钻源单据 (6) AI 工具严格遵循租户系统范围。
`;
}

export function createAnalyticsRouter(db: AppDatabase): Router {
  const router = Router();

  router.get('/kpis', (_req, res) => {
    const config = db.getTenantConfig();
    const metrics = computeKpis(db, config.selectedSystems);
    res.json({
      activeSystems: config.selectedSystems,
      metrics,
      updatedAt: new Date().toISOString(),
    });
  });

  router.get('/kpis/:id/drilldown', (req, res) => {
    const config = db.getTenantConfig();
    const drilldown = getKpiDrilldown(db, req.params.id, config.selectedSystems);
    if (!drilldown) {
      res.status(404).json({ error: `未找到指标: ${req.params.id}` });
      return;
    }
    res.json(drilldown);
  });

  router.get('/blueprint-export', (req, res) => {
    const format = String(req.query.format ?? 'json').toLowerCase();
    const config = db.getTenantConfig();
    const governance = evaluateGovernance(config.selectedSystems);

    if (format === 'md' || format === 'markdown') {
      const markdown = buildBlueprintMarkdown(config, governance);
      res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="omnifactory-blueprint.md"');
      res.send(markdown);
      return;
    }

    res.json({
      generatedAt: new Date().toISOString(),
      companyName: config.companyName,
      activePresetId: config.activePresetId,
      selectedSystems: config.selectedSystems.map((code) => ({
        code,
        name: SYSTEM_MAP[code].name,
        englishName: SYSTEM_MAP[code].englishName,
        group: SYSTEM_MAP[code].group,
        tagline: SYSTEM_MAP[code].tagline,
        annualBasePriceCny: SYSTEM_MAP[code].annualBasePriceCny,
        annualBasePriceUsd: SYSTEM_MAP[code].annualBasePriceUsd,
        implementationDays: SYSTEM_MAP[code].implementationDays,
      })),
      governance,
      markdown: buildBlueprintMarkdown(config, governance),
    });
  });

  return router;
}
