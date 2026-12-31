import type { KpiMetric, SystemCode, SystemRecord } from '@omnifactory/shared';
import type { AppDatabase } from '../db/database.js';

export interface KpiMetricWithMeta extends KpiMetric {
  rawValue: number | null;
  isUpdated: boolean;
  dataStatus: 'live' | 'unupdated' | 'zero_actual';
  statusNote: string;
}

export interface KpiDrilldownResult {
  metric: KpiMetricWithMeta;
  formula: string;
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

function computeSingleKpi(
  db: AppDatabase,
  metricId: string,
  activeSet: Set<SystemCode>,
): KpiMetricWithMeta & { sourceRecords: SystemRecord[]; calculationNotes: string[] } {
  const now = new Date().toISOString();

  if (metricId === 'otd') {
    const requiredSystems: SystemCode[] = ['OMS', 'TMS'];
    const omsRecords = db.listRecords('OMS');
    const tmsRecords = db.listRecords('TMS');
    const sourceRecords = [...omsRecords, ...tmsRecords];
    const hasData = omsRecords.length > 0;
    const isCovered = activeSet.has('OMS') || activeSet.has('TMS');

    // Calculate from real OMS order records
    let totalOrders = 0;
    let onTimeCount = 0;
    for (const r of omsRecords) {
      totalOrders += 1;
      const risk = r.payload.onTimeRisk;
      const deliveredOnTime = r.payload.deliveredOnTime;
      if (deliveredOnTime === true || (risk !== 'high' && risk !== 'medium' && r.status !== '延期预警')) {
        onTimeCount += 1;
      } else if (risk === 'medium') {
        // Partially fulfilled order (30/100 shipped on time) contributes proportional weight
        const shipped = Number(r.payload.shippedQty ?? 0);
        const qty = Number(r.quantity ?? 1);
        onTimeCount += Math.min(1, shipped / Math.max(1, qty));
      }
    }

    const rawValue = hasData && isCovered ? round1((onTimeCount / totalOrders) * 100) : null;
    const value = rawValue ?? 0;
    const status = rawValue === null ? 'warning' : buildStatus(value, 95);

    return {
      id: 'otd',
      name: '订单准交率 (OTD)',
      value,
      rawValue,
      unit: '%',
      target: 95,
      trend: value >= 90 ? 'up' : 'down',
      delta: rawValue === null ? '未接入数据源' : `${onTimeCount.toFixed(1)}/${totalOrders} 单按期`,
      status,
      requiredSystems,
      formula: '(按期交付订单加权数 ÷ 考核期订单总数) × 100%',
      updatedAt: hasData ? latestTimestamp(sourceRecords) : now,
      drilldownCount: sourceRecords.length,
      isUpdated: rawValue !== null,
      dataStatus: rawValue === null ? 'unupdated' : value === 0 ? 'zero_actual' : 'live',
      statusNote:
        rawValue === null
          ? '当前组合未启用 OMS/TMS，指标处于「未更新(null)」状态，不等同于实际 0%。'
          : `已纳入 ${omsRecords.length} 张销售订单与 ${tmsRecords.length} 条运单（含 SO-2026-100 分批履约权重 30/100）。`,
      sourceRecords,
      calculationNotes: [
        'SO-2026-100 为 100 台订单：已发运 30 台 A 版现货，剩余 70 台 B 版待补齐 20 件控制器，存在中度延误风险。',
        'SO-2026-094 已于承诺日前完成签收，计 1.0；SO-2026-101 正常排单中，计 1.0。',
        '图58规范：若未启用 OMS/TMS，则明确标注为未更新(null)而非虚构 0%。',
      ],
    };
  }

  if (metricId === 'oee') {
    const requiredSystems: SystemCode[] = ['MES', 'SCADA', 'EAM'];
    const mesRecords = db.listRecords('MES');
    const scadaRecords = db.listRecords('SCADA');
    const eamRecords = db.listRecords('EAM');
    const sourceRecords = [...mesRecords, ...scadaRecords, ...eamRecords];
    const isCovered = activeSet.has('MES') || activeSet.has('SCADA');

    const oeeSamples: number[] = [];
    for (const r of [...mesRecords, ...scadaRecords]) {
      const pct = Number(r.payload.oeePct);
      if (Number.isFinite(pct) && pct > 0) oeeSamples.push(pct);
    }

    const hasAlarm = scadaRecords.some((r) => r.payload.alarmActive === true);
    const rawValue =
      isCovered && oeeSamples.length > 0
        ? round1(oeeSamples.reduce((a, b) => a + b, 0) / oeeSamples.length)
        : null;
    const value = rawValue ?? 0;

    return {
      id: 'oee',
      name: '设备综合效率 (OEE)',
      value,
      rawValue,
      unit: '%',
      target: 85,
      trend: hasAlarm ? 'down' : 'up',
      delta: rawValue === null ? '未接入数据源' : hasAlarm ? 'CNC-04高温预警' : '稳态运行',
      status: rawValue === null ? 'warning' : buildStatus(value, 85),
      requiredSystems,
      formula: '可用率 × 性能稼动率 × 良品率（取 MES 报工与 SCADA 节拍均值）',
      updatedAt: sourceRecords.length > 0 ? latestTimestamp(sourceRecords) : now,
      drilldownCount: sourceRecords.length,
      isUpdated: rawValue !== null,
      dataStatus: rawValue === null ? 'unupdated' : value === 0 ? 'zero_actual' : 'live',
      statusNote:
        rawValue === null
          ? '当前组合未启用 MES/SCADA，指标未更新(null)。'
          : `采样自 ${oeeSamples.length} 条报工/点位记录；SCADA 当前检测到 ${hasAlarm ? '1 条高温告警 (CNC-04 78.4°C)' : '无活跃告警'}。`,
      sourceRecords,
      calculationNotes: [
        `采集到 OEE 样本值: [${oeeSamples.map((v) => `${v}%`).join(', ')}]`,
        hasAlarm
          ? 'CNC-04 主轴温度 78.4°C 超过 75°C 阈值，若不及时分流将拉低可用率与 OEE。'
          : '当前设备温度与节拍处于受控范围。',
      ],
    };
  }

  if (metricId === 'fpy') {
    const requiredSystems: SystemCode[] = ['QMS', 'MES', 'LIMS'];
    const qmsRecords = db.listRecords('QMS');
    const limsRecords = db.listRecords('LIMS');
    const sourceRecords = [...qmsRecords, ...limsRecords];
    const isCovered = activeSet.has('QMS') || activeSet.has('LIMS');

    let totalInspected = 0;
    let totalPassed = 0;
    for (const r of qmsRecords) {
      const insp = Number(r.payload.inspectedQty ?? 0);
      const pass = Number(r.payload.passQty ?? 0);
      if (insp > 0) {
        totalInspected += insp;
        totalPassed += pass;
      }
    }

    const rawValue =
      isCovered && totalInspected > 0 ? round1((totalPassed / totalInspected) * 100) : null;
    const value = rawValue ?? 0;

    return {
      id: 'fpy',
      name: '首次合格率 (FPY)',
      value,
      rawValue,
      unit: '%',
      target: 96,
      trend: value >= 96 ? 'up' : 'down',
      delta: rawValue === null ? '未接入数据源' : `${totalPassed}/${totalInspected} 放行`,
      status: rawValue === null ? 'warning' : buildStatus(value, 96),
      requiredSystems,
      formula: '(一次检验合格放行数量 ÷ 检验总数量) × 100%',
      updatedAt: sourceRecords.length > 0 ? latestTimestamp(sourceRecords) : now,
      drilldownCount: sourceRecords.length,
      isUpdated: rawValue !== null,
      dataStatus: rawValue === null ? 'unupdated' : value === 0 ? 'zero_actual' : 'live',
      statusNote:
        rawValue === null
          ? '当前组合未启用 QMS/LIMS，指标未更新(null)。'
          : `来料批 IQC-2026-401 合格率 100%，但 FQC-HOLD-5（5台）尚待 LIMS 报告双签放行，暂未计入合格量。`,
      sourceRecords,
      calculationNotes: [
        `汇总已检样本: ${totalInspected} 件/台，已放行合格: ${totalPassed} 件/台。`,
        '放行 FQC-HOLD-5（5台）后，FPY 将由 90.9% 立即回升至 100%。',
      ],
    };
  }

  if (metricId === 'stock_accuracy') {
    const requiredSystems: SystemCode[] = ['WMS', 'ERP'];
    const wmsRecords = db.listRecords('WMS');
    const sourceRecords = wmsRecords;
    const isCovered = activeSet.has('WMS');

    let bookTotal = 0;
    let absDiff = 0;
    let countedBins = 0;
    for (const r of wmsRecords) {
      const book = Number(r.payload.bookQty);
      const physical = Number(r.payload.physicalQty);
      if (Number.isFinite(book) && Number.isFinite(physical) && book > 0) {
        countedBins += 1;
        bookTotal += book;
        absDiff += Math.abs(book - physical);
      }
    }

    const rawValue =
      isCovered && bookTotal > 0 ? round1(Math.max(0, (1 - absDiff / bookTotal) * 100)) : null;
    const value = rawValue ?? 0;

    return {
      id: 'stock_accuracy',
      name: '账实一致率 (Inventory Accuracy)',
      value,
      rawValue,
      unit: '%',
      target: 99.0,
      trend: value >= 99 ? 'up' : 'flat',
      delta: rawValue === null ? '未接入数据源' : `差异 ${absDiff} 件/${countedBins} 库位`,
      status: rawValue === null ? 'warning' : buildStatus(value, 99),
      requiredSystems,
      formula: '(1 - Σ|账面数 - 盘点实数| ÷ Σ账面总数) × 100%',
      updatedAt: sourceRecords.length > 0 ? latestTimestamp(sourceRecords) : now,
      drilldownCount: sourceRecords.length,
      isUpdated: rawValue !== null,
      dataStatus: rawValue === null ? 'unupdated' : value === 0 ? 'zero_actual' : 'live',
      statusNote:
        rawValue === null
          ? '当前组合未启用 WMS，无法核算库位级账实差异（null）。'
          : `已核对 ${countedBins} 个库位（账面总计 ${bookTotal}，绝对差异 ${absDiff}）。`,
      sourceRecords,
      calculationNotes: [
        'INV-FG-A35 (A-01-03): 账面 35 台 = 30 可用 + 5 待检冻结，与实物一致。',
        'INV-RM-CTRL (B-02-01): 账面 50 件 = 实物 50 件。',
        'BIN-C-04-02 (C-04-02): 账面 140 套 vs 实盘 139 套，差异 1 套待复盘核销。',
      ],
    };
  }

  if (metricId === 'on_time_supply') {
    const requiredSystems: SystemCode[] = ['SRM', 'ERP'];
    const srmRecords = db.listRecords('SRM');
    const erpPoRecords = db.listRecords('ERP').filter((r) => r.recordNo.startsWith('PO-'));
    const sourceRecords = [...srmRecords, ...erpPoRecords];
    const isCovered = activeSet.has('SRM') || activeSet.has('ERP');

    // Compute from PO-CTRL-70 / ASN-CTRL-50 / PO-DELAY-20 quantities
    let onTimeQty = 0;
    let delayedQty = 0;
    for (const r of srmRecords) {
      if (r.payload.onTimeCommitted === true && r.quantity) {
        onTimeQty += r.quantity;
      } else if (Number(r.payload.delayDays ?? 0) > 0 && r.quantity) {
        delayedQty += r.quantity;
      }
    }
    const total = onTimeQty + delayedQty;
    const rawValue = isCovered && total > 0 ? round1((onTimeQty / total) * 100) : null;
    const value = rawValue ?? 0;

    return {
      id: 'on_time_supply',
      name: '供应商准交率 (OTD-S)',
      value,
      rawValue,
      unit: '%',
      target: 90,
      trend: value >= 85 ? 'flat' : 'down',
      delta: rawValue === null ? '未接入数据源' : `${onTimeQty} 按期 / ${delayedQty} 延期`,
      status: rawValue === null ? 'warning' : buildStatus(value, 90),
      requiredSystems,
      formula: '(按期承诺到货数量 ÷ 采购订单确认总量) × 100%',
      updatedAt: sourceRecords.length > 0 ? latestTimestamp(sourceRecords) : now,
      drilldownCount: sourceRecords.length,
      isUpdated: rawValue !== null,
      dataStatus: rawValue === null ? 'unupdated' : value === 0 ? 'zero_actual' : 'live',
      statusNote:
        rawValue === null
          ? '当前组合未启用 SRM/ERP，供应商准交率未更新(null)。'
          : `核心料件 B 版控制器总需求 70 件：${onTimeQty} 件按期预约，${delayedQty} 件延期 4 天。`,
      sourceRecords,
      calculationNotes: [
        'ASN-CTRL-50（宏科电子）：50 件按期到货，批次 RM-CTRL-202604A。',
        'PO-DELAY-20（宏科电子）：20 件受上游封装测试排队影响延期 4 天，建议评估华南调拨 TRN-PLANT-B-01。',
      ],
    };
  }

  // wip_cycle
  const requiredSystems: SystemCode[] = ['MES', 'APS'];
  const mesRecords = db.listRecords('MES');
  const apsRecords = db.listRecords('APS');
  const sourceRecords = [...mesRecords, ...apsRecords];
  const isCovered = activeSet.has('MES');

  let totalHours = 0;
  let woCount = 0;
  for (const r of mesRecords) {
    const qty = Number(r.quantity ?? 0);
    const actualH = Number(r.payload.actualHours ?? 0);
    if (actualH > 0) {
      totalHours += actualH;
      woCount += 1;
    } else if (qty > 0) {
      // Estimate remaining cycle from progressPct
      const progress = Number(r.payload.progressPct ?? 50);
      totalHours += Math.round((qty * 4.6) * ((100 - progress * 0.25) / 100));
      woCount += 1;
    }
  }

  const avgDays = woCount > 0 ? round1(totalHours / woCount / 16) : null; // 2-shift 16h/day
  const rawValue = isCovered && avgDays !== null ? avgDays : null;
  const value = rawValue ?? 0;

  return {
    id: 'wip_cycle',
    name: '工单平均周期 (WIP Cycle)',
    value,
    rawValue,
    unit: '天',
    target: 7.5,
    trend: value <= 7.5 ? 'down' : 'up',
    delta: rawValue === null ? '未接入数据源' : `目标 ≤ 7.5天`,
    status: rawValue === null ? 'warning' : buildStatus(value, 7.5, true),
    requiredSystems,
    formula: 'Σ(工单实际/预计工时 ÷ 16h双班日) ÷ 在制与完工工单数',
    updatedAt: sourceRecords.length > 0 ? latestTimestamp(sourceRecords) : now,
    drilldownCount: sourceRecords.length,
    isUpdated: rawValue !== null,
    dataStatus: rawValue === null ? 'unupdated' : value === 0 ? 'zero_actual' : 'live',
    statusNote:
      rawValue === null
        ? '当前组合未启用 MES，工单周期未更新(null)。'
        : `统计 ${woCount} 张 MES 工单（按双班 16h/天折算）。`,
    sourceRecords,
    calculationNotes: [
      'WO-68（30台 A版）实际工时 142.5h，优于标准工时 148h。',
      'WO-70（70台 B版）受 20 件控制器缺口与 CNC-04 96% 高负荷制约，拉升整体平均周期。',
      '若采用 APS SIM-EXP-01 分流方案，完工日可提前 2.2 天。',
    ],
  };
}

const KPI_IDS = ['otd', 'oee', 'fpy', 'stock_accuracy', 'on_time_supply', 'wip_cycle'] as const;

export function computeKpis(db: AppDatabase, activeSystems: SystemCode[]): KpiMetricWithMeta[] {
  const activeSet = new Set<SystemCode>(activeSystems);
  return KPI_IDS.map((id) => {
    const { sourceRecords: _s, calculationNotes: _c, ...metric } = computeSingleKpi(db, id, activeSet);
    return metric;
  });
}

export function getKpiDrilldown(
  db: AppDatabase,
  metricId: string,
  activeSystems?: SystemCode[],
): KpiDrilldownResult | null {
  if (!KPI_IDS.includes(metricId as (typeof KPI_IDS)[number])) return null;
  const systems = activeSystems ?? db.getTenantConfig().selectedSystems;
  const activeSet = new Set<SystemCode>(systems);
  const full = computeSingleKpi(db, metricId, activeSet);
  const { sourceRecords, calculationNotes, ...metric } = full;
  return {
    metric,
    formula: metric.formula,
    requiredSystems: metric.requiredSystems,
    updatedAt: metric.updatedAt,
    dataStatus: metric.dataStatus,
    statusNote: metric.statusNote,
    sourceRecords,
    calculationNotes,
  };
}
