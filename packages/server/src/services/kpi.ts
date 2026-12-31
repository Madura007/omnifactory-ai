import type { KpiMetric, SystemCode, SystemRecord } from '@omnifactory/shared';
import type { AppDatabase, KpiDefinitionRow } from '../db/database.js';

export interface KpiMetricWithMeta extends KpiMetric {
  rawValue: number | null;
  isUpdated: boolean;
  dataStatus: 'live' | 'unupdated' | 'zero_actual';
  statusNote: string;
}

export interface KpiDrilldownResult {
  metric: KpiMetricWithMeta;
  formula: string;
  formulaVersion: string;
  effectiveFrom: string;
  requiredSystems: SystemCode[];
  updatedAt: string;
  dataStatus: 'live' | 'unupdated' | 'zero_actual';
  statusNote: string;
  sourceRecords: SystemRecord[];
  calculationNotes: string[];
}

function round1(val: number): number {
  return Math.round(val * 10) / 10;
}

function latestTimestamp(records: SystemRecord[]): string {
  if (records.length === 0) return new Date().toISOString();
  return records
    .map((r) => r.updatedAt)
    .sort()
    .at(-1)!;
}

function buildStatus(
  value: number,
  target: number,
  lowerIsBetter = false,
): KpiMetric['status'] {
  if (lowerIsBetter) {
    if (value <= target) return 'healthy';
    if (value <= target * 1.25) return 'warning';
    return 'critical';
  }
  if (value >= target) return 'healthy';
  if (value >= target * 0.88) return 'warning';
  return 'critical';
}

function fallbackDef(id: string): KpiDefinitionRow {
  return {
    id,
    tenantId: 'default',
    name: id.toUpperCase(),
    unit: '%',
    target: 90,
    lowerIsBetter: false,
    requiredSystems: [],
    formula: '',
    formulaVersion: 'v1.0.0',
    effectiveFrom: '2026-01-01T00:00:00.000Z',
    updatedAt: new Date().toISOString(),
  };
}

function computeSingleKpi(
  db: AppDatabase,
  metricId: string,
  activeSet: Set<SystemCode>,
): KpiMetricWithMeta & { sourceRecords: SystemRecord[]; calculationNotes: string[] } {
  const def = db.getKpiDefinition(metricId) ?? fallbackDef(metricId);
  const excludeDemo = db.appMode === 'production';
  const now = new Date().toISOString();

  if (metricId === 'otd') {
    const omsRecords = db.listRecords('OMS', { excludeDemo });
    const tmsRecords = db.listRecords('TMS', { excludeDemo });
    const sourceRecords = [...omsRecords, ...tmsRecords];
    const isCovered = activeSet.has('OMS') || activeSet.has('TMS');

    let totalOrders = 0;
    let onTimeCount = 0;
    const partialNotes: string[] = [];
    for (const r of omsRecords) {
      totalOrders += 1;
      const risk = r.payload.onTimeRisk;
      const deliveredOnTime = r.payload.deliveredOnTime;
      if (deliveredOnTime === true || (risk !== 'high' && risk !== 'medium' && r.status !== '延期预警')) {
        onTimeCount += 1;
      } else if (risk === 'medium') {
        const shipped = Number(r.payload.shippedQty ?? 0);
        const qty = Number(r.quantity ?? 1);
        const weight = Math.min(1, shipped / Math.max(1, qty));
        onTimeCount += weight;
        partialNotes.push(`${r.recordNo}: 分批履约权重 ${shipped}/${qty}`);
      } else {
        partialNotes.push(`${r.recordNo}: 存在延误风险，计 0`);
      }
    }

    const rawValue = isCovered && totalOrders > 0 ? round1((onTimeCount / totalOrders) * 100) : null;
    const value = rawValue ?? 0;

    return {
      id: def.id,
      name: def.name,
      value,
      rawValue,
      unit: def.unit,
      target: def.target,
      trend: rawValue === null ? 'flat' : value >= def.target - 5 ? 'up' : 'down',
      delta: rawValue === null ? '未更新(null)' : `${onTimeCount.toFixed(1)}/${totalOrders} 单按期`,
      status: rawValue === null ? 'warning' : buildStatus(value, def.target, def.lowerIsBetter),
      requiredSystems: def.requiredSystems,
      formula: def.formula,
      formulaVersion: def.formulaVersion,
      effectiveFrom: def.effectiveFrom,
      updatedAt: sourceRecords.length > 0 ? latestTimestamp(sourceRecords) : now,
      drilldownCount: sourceRecords.length,
      isUpdated: rawValue !== null,
      dataStatus: rawValue === null ? 'unupdated' : value === 0 ? 'zero_actual' : 'live',
      statusNote:
        rawValue === null
          ? '当前未启用必需系统或暂无有效订单数据，指标处于「未更新(null)」状态，不等同于实际 0%。'
          : `已纳入 ${omsRecords.length} 条订单记录与 ${tmsRecords.length} 条运单记录（口径 ${def.formulaVersion}）。`,
      sourceRecords,
      calculationNotes:
        partialNotes.length > 0
          ? partialNotes
          : totalOrders > 0
            ? [`全部 ${totalOrders} 条订单均按期履约或处于正常排单窗口。`]
            : ['当前无可用订单数据。'],
    };
  }

  if (metricId === 'oee') {
    const mesRecords = db.listRecords('MES', { excludeDemo });
    const scadaRecords = db.listRecords('SCADA', { excludeDemo });
    const eamRecords = db.listRecords('EAM', { excludeDemo });
    const sourceRecords = [...mesRecords, ...scadaRecords, ...eamRecords];
    const isCovered = activeSet.has('MES') || activeSet.has('SCADA');

    const compositeOee: number[] = [];
    const sampleOee: number[] = [];
    const notes: string[] = [];

    for (const r of [...mesRecords, ...scadaRecords]) {
      const avail = Number(r.payload.availabilityPct);
      const perf = Number(r.payload.performancePct);
      const qual = Number(r.payload.qualityPct);
      if (
        Number.isFinite(avail) &&
        Number.isFinite(perf) &&
        Number.isFinite(qual) &&
        avail >= 0 &&
        perf >= 0 &&
        qual >= 0
      ) {
        const computed = (avail / 100) * (perf / 100) * (qual / 100) * 100;
        compositeOee.push(round1(computed));
        notes.push(`${r.recordNo}: 三因子计算 OEE = ${round1(computed)}%`);
        continue;
      }
      const pct = Number(r.payload.oeePct);
      if (Number.isFinite(pct) && pct >= 0) {
        sampleOee.push(pct);
      }
    }

    const usedSamples = compositeOee.length > 0 ? compositeOee : sampleOee;
    const alarmRecords = scadaRecords.filter((r) => r.payload.alarmActive === true);
    const rawValue =
      isCovered && usedSamples.length > 0
        ? round1(usedSamples.reduce((a, b) => a + b, 0) / usedSamples.length)
        : null;
    const value = rawValue ?? 0;

    if (compositeOee.length === 0 && sampleOee.length > 0) {
      notes.push(`当前记录未包含可用率/性能/良品率三分量，已回退使用 ${sampleOee.length} 条实测 oeePct 样本均值。`);
    }
    if (alarmRecords.length > 0) {
      notes.push(`当前存在 ${alarmRecords.length} 条活跃设备告警: ${alarmRecords.map((a) => a.recordNo).join('、')}`);
    }

    return {
      id: def.id,
      name: def.name,
      value,
      rawValue,
      unit: def.unit,
      target: def.target,
      trend: rawValue === null ? 'flat' : alarmRecords.length > 0 ? 'down' : 'up',
      delta:
        rawValue === null
          ? '未更新(null)'
          : alarmRecords.length > 0
            ? `${alarmRecords.length} 条活跃告警`
            : `${usedSamples.length} 个有效样本`,
      status: rawValue === null ? 'warning' : buildStatus(value, def.target, def.lowerIsBetter),
      requiredSystems: def.requiredSystems,
      formula: def.formula,
      formulaVersion: def.formulaVersion,
      effectiveFrom: def.effectiveFrom,
      updatedAt: sourceRecords.length > 0 ? latestTimestamp(sourceRecords) : now,
      drilldownCount: sourceRecords.length,
      isUpdated: rawValue !== null,
      dataStatus: rawValue === null ? 'unupdated' : value === 0 ? 'zero_actual' : 'live',
      statusNote:
        rawValue === null
          ? '当前未启用 MES/SCADA 或无有效 OEE 样本数据（null）。'
          : `采样自 ${usedSamples.length} 条${compositeOee.length > 0 ? '三因子' : '实测均值'}记录。`,
      sourceRecords,
      calculationNotes: notes.length > 0 ? notes : ['当前暂无设备 OEE 采集数据。'],
    };
  }

  if (metricId === 'fpy') {
    const qmsRecords = db.listRecords('QMS', { excludeDemo });
    const limsRecords = db.listRecords('LIMS', { excludeDemo });
    const sourceRecords = [...qmsRecords, ...limsRecords];
    const isCovered = activeSet.has('QMS') || activeSet.has('LIMS');

    let totalInspected = 0;
    let totalPassed = 0;
    const heldLots: string[] = [];
    for (const r of qmsRecords) {
      const insp = Number(r.payload.inspectedQty ?? 0);
      const pass = Number(r.payload.passQty ?? 0);
      if (insp > 0) {
        totalInspected += insp;
        totalPassed += pass;
      }
      if (String(r.payload.decision ?? '').toUpperCase() === 'HOLD') {
        heldLots.push(r.recordNo);
      }
    }

    const rawValue =
      isCovered && totalInspected > 0 ? round1((totalPassed / totalInspected) * 100) : null;
    const value = rawValue ?? 0;

    return {
      id: def.id,
      name: def.name,
      value,
      rawValue,
      unit: def.unit,
      target: def.target,
      trend: rawValue === null ? 'flat' : value >= def.target ? 'up' : 'down',
      delta: rawValue === null ? '未更新(null)' : `${totalPassed}/${totalInspected} 放行`,
      status: rawValue === null ? 'warning' : buildStatus(value, def.target, def.lowerIsBetter),
      requiredSystems: def.requiredSystems,
      formula: def.formula,
      formulaVersion: def.formulaVersion,
      effectiveFrom: def.effectiveFrom,
      updatedAt: sourceRecords.length > 0 ? latestTimestamp(sourceRecords) : now,
      drilldownCount: sourceRecords.length,
      isUpdated: rawValue !== null,
      dataStatus: rawValue === null ? 'unupdated' : value === 0 ? 'zero_actual' : 'live',
      statusNote:
        rawValue === null
          ? '当前未启用 QMS/LIMS 或无检验批记录（null）。'
          : heldLots.length > 0
            ? `尚有 ${heldLots.length} 个待检冻结批次（${heldLots.join('、')}）未计入合格放行量。`
            : `全部 ${totalInspected} 个检验样本已完成放行判定。`,
      sourceRecords,
      calculationNotes:
        totalInspected > 0
          ? [
              `累计检验量: ${totalInspected}，合格放行量: ${totalPassed}。`,
              ...(heldLots.length > 0 ? [`冻结待判批次: ${heldLots.join('、')}`] : []),
            ]
          : ['当前无检验记录数据。'],
    };
  }

  if (metricId === 'stock_accuracy') {
    const wmsRecords = db.listRecords('WMS', { excludeDemo });
    const sourceRecords = wmsRecords;
    const isCovered = activeSet.has('WMS');

    let bookTotal = 0;
    let absDiff = 0;
    let countedBins = 0;
    const diffNotes: string[] = [];

    for (const r of wmsRecords) {
      const book = Number(r.payload.bookQty);
      const physical = Number(r.payload.physicalQty);
      if (Number.isFinite(book) && Number.isFinite(physical) && book > 0) {
        countedBins += 1;
        bookTotal += book;
        const d = Math.abs(book - physical);
        absDiff += d;
        if (d > 0) {
          diffNotes.push(`${r.recordNo}: 账面 ${book} vs 实盘 ${physical}（差异 ${d}）`);
        }
      }
    }

    const rawValue =
      isCovered && bookTotal > 0 ? round1(Math.max(0, (1 - absDiff / bookTotal) * 100)) : null;
    const value = rawValue ?? 0;

    return {
      id: def.id,
      name: def.name,
      value,
      rawValue,
      unit: def.unit,
      target: def.target,
      trend: rawValue === null ? 'flat' : value >= def.target ? 'up' : 'flat',
      delta: rawValue === null ? '未更新(null)' : `差异 ${absDiff}/${countedBins} 库位`,
      status: rawValue === null ? 'warning' : buildStatus(value, def.target, def.lowerIsBetter),
      requiredSystems: def.requiredSystems,
      formula: def.formula,
      formulaVersion: def.formulaVersion,
      effectiveFrom: def.effectiveFrom,
      updatedAt: sourceRecords.length > 0 ? latestTimestamp(sourceRecords) : now,
      drilldownCount: sourceRecords.length,
      isUpdated: rawValue !== null,
      dataStatus: rawValue === null ? 'unupdated' : value === 0 ? 'zero_actual' : 'live',
      statusNote:
        rawValue === null
          ? '当前未启用 WMS 或无盘点库位记录（null）。'
          : `已核对 ${countedBins} 个库位（账面合计 ${bookTotal}，绝对差异 ${absDiff}）。`,
      sourceRecords,
      calculationNotes:
        diffNotes.length > 0
          ? diffNotes
          : countedBins > 0
            ? [`${countedBins} 个库位账实完全一致，零差异。`]
            : ['当前无有效盘点数据。'],
    };
  }

  if (metricId === 'on_time_supply') {
    const srmRecords = db.listRecords('SRM', { excludeDemo });
    const erpPoRecords = db
      .listRecords('ERP', { excludeDemo })
      .filter((r) => r.recordNo.toUpperCase().startsWith('PO-'));
    const sourceRecords = [...srmRecords, ...erpPoRecords];
    const isCovered = activeSet.has('SRM') || activeSet.has('ERP');

    let onTimeQty = 0;
    let delayedQty = 0;
    const delayNotes: string[] = [];
    for (const r of srmRecords) {
      if (r.payload.onTimeCommitted === true && r.quantity) {
        onTimeQty += r.quantity;
      } else if (Number(r.payload.delayDays ?? 0) > 0 && r.quantity) {
        delayedQty += r.quantity;
        delayNotes.push(`${r.recordNo}: 延期 ${Number(r.payload.delayDays)} 天（${r.quantity} ${r.unit ?? '件'}）`);
      }
    }
    const total = onTimeQty + delayedQty;
    const rawValue = isCovered && total > 0 ? round1((onTimeQty / total) * 100) : null;
    const value = rawValue ?? 0;

    return {
      id: def.id,
      name: def.name,
      value,
      rawValue,
      unit: def.unit,
      target: def.target,
      trend: rawValue === null ? 'flat' : value >= def.target ? 'up' : 'down',
      delta: rawValue === null ? '未更新(null)' : `${onTimeQty} 按期 / ${delayedQty} 延期`,
      status: rawValue === null ? 'warning' : buildStatus(value, def.target, def.lowerIsBetter),
      requiredSystems: def.requiredSystems,
      formula: def.formula,
      formulaVersion: def.formulaVersion,
      effectiveFrom: def.effectiveFrom,
      updatedAt: sourceRecords.length > 0 ? latestTimestamp(sourceRecords) : now,
      drilldownCount: sourceRecords.length,
      isUpdated: rawValue !== null,
      dataStatus: rawValue === null ? 'unupdated' : value === 0 ? 'zero_actual' : 'live',
      statusNote:
        rawValue === null
          ? '当前未启用 SRM/ERP 或无采购交期承诺数据（null）。'
          : `已统计承诺总量 ${total}（按期 ${onTimeQty}，延期 ${delayedQty}）。`,
      sourceRecords,
      calculationNotes:
        delayNotes.length > 0
          ? delayNotes
          : total > 0
            ? ['当前全部采购承诺交期均按期推进。']
            : ['当前无采购承诺数据。'],
    };
  }

  // wip_cycle
  const mesRecords = db.listRecords('MES', { excludeDemo });
  const apsRecords = db.listRecords('APS', { excludeDemo });
  const sourceRecords = [...mesRecords, ...apsRecords];
  const isCovered = activeSet.has('MES');

  let totalHours = 0;
  let woCount = 0;
  const notes: string[] = [];
  for (const r of mesRecords) {
    const qty = Number(r.quantity ?? 0);
    const actualH = Number(r.payload.actualHours ?? 0);
    if (actualH > 0) {
      totalHours += actualH;
      woCount += 1;
      notes.push(`${r.recordNo}: 实绩工时 ${actualH}h`);
    } else if (qty > 0) {
      const progress = Number(r.payload.progressPct ?? 50);
      const est = Math.round(qty * 4.6 * ((100 - progress * 0.25) / 100));
      totalHours += est;
      woCount += 1;
      notes.push(`${r.recordNo}: 按进度 ${progress}% 估算工时 ${est}h`);
    }
  }

  const avgDays = woCount > 0 ? round1(totalHours / woCount / 16) : null;
  const rawValue = isCovered && avgDays !== null ? avgDays : null;
  const value = rawValue ?? 0;

  return {
    id: def.id,
    name: def.name,
    value,
    rawValue,
    unit: def.unit,
    target: def.target,
    trend: rawValue === null ? 'flat' : value <= def.target ? 'down' : 'up',
    delta: rawValue === null ? '未更新(null)' : `目标 ≤ ${def.target}${def.unit}`,
    status: rawValue === null ? 'warning' : buildStatus(value, def.target, def.lowerIsBetter),
    requiredSystems: def.requiredSystems,
    formula: def.formula,
    formulaVersion: def.formulaVersion,
    effectiveFrom: def.effectiveFrom,
    updatedAt: sourceRecords.length > 0 ? latestTimestamp(sourceRecords) : now,
    drilldownCount: sourceRecords.length,
    isUpdated: rawValue !== null,
    dataStatus: rawValue === null ? 'unupdated' : value === 0 ? 'zero_actual' : 'live',
    statusNote:
      rawValue === null
        ? '当前未启用 MES 或无在制工单数据（null）。'
        : `统计 ${woCount} 张 MES 工单（按双班 16h/天折算）。`,
    sourceRecords,
    calculationNotes: notes.length > 0 ? notes : ['当前暂无工单周期数据。'],
  };
}

export function computeKpis(db: AppDatabase, activeSystems: SystemCode[]): KpiMetricWithMeta[] {
  const activeSet = new Set<SystemCode>(activeSystems);
  const defs = db.listKpiDefinitions();
  const ids =
    defs.length > 0
      ? defs.map((d) => d.id)
      : ['otd', 'oee', 'fpy', 'stock_accuracy', 'on_time_supply', 'wip_cycle'];
  return ids.map((id) => {
    const { sourceRecords: _s, calculationNotes: _c, ...metric } = computeSingleKpi(
      db,
      id,
      activeSet,
    );
    return metric;
  });
}

export function getKpiDrilldown(
  db: AppDatabase,
  metricId: string,
  activeSystems?: SystemCode[],
): KpiDrilldownResult | null {
  const def = db.getKpiDefinition(metricId);
  if (!def) return null;
  const systems = activeSystems ?? db.getTenantConfig().selectedSystems;
  const activeSet = new Set<SystemCode>(systems);
  const full = computeSingleKpi(db, metricId, activeSet);
  const { sourceRecords, calculationNotes, ...metric } = full;
  return {
    metric,
    formula: def.formula,
    formulaVersion: def.formulaVersion,
    effectiveFrom: def.effectiveFrom,
    requiredSystems: def.requiredSystems,
    updatedAt: metric.updatedAt,
    dataStatus: metric.dataStatus,
    statusNote: metric.statusNote,
    sourceRecords,
    calculationNotes,
  };
}
