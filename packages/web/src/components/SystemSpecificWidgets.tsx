import { useMemo } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  Boxes,
  CheckCircle2,
  Cpu,
  Gauge,
  GitCompareArrows,
  Inbox,
  ShieldAlert,
  Thermometer,
  Truck,
  Wrench,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { SystemCode, SystemRecord } from '@omnifactory/shared';

interface SystemSpecificWidgetsProps {
  code: SystemCode;
  records: SystemRecord[];
}

function getNum(val: unknown): number | null {
  if (val === null || val === undefined || val === '') return null;
  const n = Number(val);
  return Number.isFinite(n) ? n : null;
}

function EmptyWidgetState({ title, description }: { title: string; description: string }) {
  return (
    <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-slate-300 bg-slate-50/70 px-4 py-8 text-center dark:border-slate-700 dark:bg-slate-900/50">
      <Inbox className="mb-2 h-6 w-6 text-slate-400" />
      <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">{title}</div>
      <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">{description}</p>
    </div>
  );
}

export function SystemSpecificWidgets({ code, records }: SystemSpecificWidgetsProps) {
  const summary = useMemo(() => {
    const total = records.length;
    const done = records.filter((r) =>
      /DONE|PASS|COMPLETED|RELEASED|SHIPPED|CLOSED|SYNCED|OK|APPROVED/i.test(r.status),
    ).length;
    const alert = records.filter((r) =>
      /HOLD|FAIL|ALARM|DELAY|WARN|CRITICAL|BLOCK|ERROR|FAULT|OVER/i.test(r.status),
    ).length;
    const qtySum = records.reduce((acc, r) => acc + (r.quantity ?? 0), 0);
    return { total, done, alert, qtySum };
  }, [records]);

  if (records.length === 0) {
    return (
      <EmptyWidgetState
        title={`暂无 ${code} 业务单据与图表采样`}
        description="新增或导入单据后，此处将自动依据实时数据库记录生成领域指标与可视化图表。"
      />
    );
  }

  if (code === 'APS') {
    const apsData: { resource: string; load: number; recordNo: string }[] = [];
    for (const r of records) {
      const resources = r.payload.resources;
      if (Array.isArray(resources)) {
        for (const item of resources) {
          if (item && typeof item === 'object') {
            const obj = item as Record<string, unknown>;
            const load = getNum(obj.loadPct ?? obj.utilization ?? obj.load);
            if (load !== null) {
              apsData.push({
                resource: String(obj.name ?? obj.resource ?? obj.code ?? r.recordNo),
                load,
                recordNo: r.recordNo,
              });
            }
          }
        }
      } else {
        const load = getNum(r.payload.loadPct ?? r.payload.utilization ?? r.payload.load);
        if (load !== null) {
          apsData.push({
            resource: String(r.payload.resource ?? r.recordNo),
            load,
            recordNo: r.recordNo,
          });
        }
      }
    }

    if (apsData.length === 0) {
      return (
        <EmptyWidgetState
          title="APS 暂无资源负荷率字段"
          description={`已加载 ${records.length} 条排程单据，但 payload 中暂未包含 loadPct / utilization / resources 负荷采样。`}
        />
      );
    }

    const bottleneck = [...apsData].sort((a, b) => b.load - a.load)[0];
    const highLoadCount = apsData.filter((d) => d.load >= 90).length;

    return (
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <div className="lg:col-span-2 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                关键资源有限产能负荷率 (%)
              </h4>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                依据当前 {records.length} 条排程单据实时聚合，90% 以上为瓶颈约束资源
              </p>
            </div>
            {bottleneck && (
              <span
                className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                  bottleneck.load >= 90
                    ? 'bg-rose-500/15 text-rose-600 dark:text-rose-400'
                    : 'bg-cyan-500/15 text-cyan-700 dark:text-cyan-300'
                }`}
              >
                <AlertTriangle className="h-3.5 w-3.5" />
                最高负荷: {bottleneck.resource} {bottleneck.load}%
              </span>
            )}
          </div>
          <div className="h-52">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={apsData}
                layout="vertical"
                margin={{ left: 24, right: 24, top: 4, bottom: 4 }}
              >
                <CartesianGrid strokeDasharray="3 3" strokeOpacity={0.2} />
                <XAxis type="number" domain={[0, 110]} tick={{ fontSize: 11 }} unit="%" />
                <YAxis type="category" dataKey="resource" width={120} tick={{ fontSize: 11 }} />
                <Tooltip
                  formatter={(v: number) => [`${v}%`, '产能负荷']}
                  contentStyle={{ borderRadius: 8, fontSize: 12 }}
                />
                <ReferenceLine
                  x={90}
                  stroke="#f43f5e"
                  strokeDasharray="4 4"
                  label={{ value: '瓶颈 90%', fontSize: 10, fill: '#f43f5e' }}
                />
                <Bar dataKey="load" radius={[0, 6, 6, 0]} barSize={22}>
                  {apsData.map((entry) => (
                    <Cell
                      key={`${entry.recordNo}-${entry.resource}`}
                      fill={
                        entry.load >= 90 ? '#f43f5e' : entry.load >= 75 ? '#f59e0b' : '#06b6d4'
                      }
                    />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900 flex flex-col justify-between gap-3">
          <div>
            <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              排程冻结窗口摘要
            </h4>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              基于当前 {records.length} 条排程单据实时汇总
            </p>
          </div>
          <div className="space-y-2.5 text-xs">
            <div className="flex items-center justify-between rounded-lg bg-rose-500/10 px-3 py-2">
              <span className="text-rose-700 dark:text-rose-300 font-medium">
                高负荷资源 (≥90%)
              </span>
              <span className="font-mono font-bold text-rose-600 dark:text-rose-400">
                {highLoadCount} 台
              </span>
            </div>
            <div className="flex items-center justify-between rounded-lg bg-amber-500/10 px-3 py-2">
              <span className="text-amber-700 dark:text-amber-300 font-medium">累计排产数量</span>
              <span className="font-mono font-bold text-amber-600 dark:text-amber-400">
                {summary.qtySum}
              </span>
            </div>
            <div className="flex items-center justify-between rounded-lg bg-cyan-500/10 px-3 py-2">
              <span className="text-cyan-700 dark:text-cyan-300 font-medium">在排单据数</span>
              <span className="font-mono font-bold text-cyan-600 dark:text-cyan-400">
                {summary.total} 单
              </span>
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (code === 'SCADA') {
    const tempRecord = records.find(
      (r) => Array.isArray(r.payload.series) || Array.isArray(r.payload.trend),
    );
    const threshold = getNum(
      tempRecord?.payload.threshold ?? tempRecord?.payload.alarmThreshold,
    );
    const currentVal = getNum(
      tempRecord?.payload.currentValue ?? tempRecord?.payload.temperature,
    );
    const unit = String(tempRecord?.payload.unit ?? tempRecord?.unit ?? '°C');
    const raw = tempRecord?.payload.series ?? tempRecord?.payload.trend;

    const seriesData = Array.isArray(raw)
      ? raw
          .map((item, idx) => {
            if (typeof item === 'number') {
              return { t: `T${String(idx + 1).padStart(2, '0')}`, val: item };
            }
            if (item && typeof item === 'object') {
              const obj = item as Record<string, unknown>;
              const v = getNum(obj.v ?? obj.value ?? obj.temp);
              if (v === null) return null;
              return {
                t: String(obj.t ?? obj.time ?? obj.ts ?? `P${idx + 1}`),
                val: v,
              };
            }
            return null;
          })
          .filter((x): x is { t: string; val: number } => x !== null)
      : [];

    if (!tempRecord || seriesData.length === 0) {
      return (
        <EmptyWidgetState
          title="SCADA 暂无时序遥测点位曲线"
          description={`已加载 ${records.length} 条点位记录，但暂未包含 series / trend 历史曲线数组。`}
        />
      );
    }

    const latestVal = currentVal ?? seriesData[seriesData.length - 1].val;
    const isAlarm = threshold !== null && latestVal >= threshold;

    return (
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-4">
        <div className="lg:col-span-3 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Thermometer
                className={`h-4 w-4 ${isAlarm ? 'text-rose-500' : 'text-cyan-500'}`}
              />
              <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                {tempRecord.title} ({tempRecord.recordNo})
              </h4>
            </div>
            <span
              className={`rounded-full px-2.5 py-0.5 font-mono text-xs font-semibold ${
                isAlarm
                  ? 'bg-rose-500/15 text-rose-600 dark:text-rose-400'
                  : 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
              }`}
            >
              当前 {latestVal}
              {unit}
              {threshold !== null ? ` · 阈值 ${threshold}${unit}` : ''}
              {threshold !== null ? (isAlarm ? ' · 超限告警' : ' · 正常') : ''}
            </span>
          </div>
          <div className="h-52">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={seriesData} margin={{ left: 0, right: 16, top: 8, bottom: 0 }}>
                <defs>
                  <linearGradient id="tempGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop
                      offset="5%"
                      stopColor={isAlarm ? '#f43f5e' : '#06b6d4'}
                      stopOpacity={0.35}
                    />
                    <stop
                      offset="95%"
                      stopColor={isAlarm ? '#f43f5e' : '#06b6d4'}
                      stopOpacity={0.02}
                    />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" strokeOpacity={0.2} />
                <XAxis dataKey="t" tick={{ fontSize: 10 }} />
                <YAxis domain={['auto', 'auto']} tick={{ fontSize: 10 }} unit={unit} />
                <Tooltip
                  formatter={(v: number) => [`${v}${unit}`, '采集值']}
                  contentStyle={{ borderRadius: 8, fontSize: 12 }}
                />
                {threshold !== null && (
                  <ReferenceLine
                    y={threshold}
                    stroke="#f43f5e"
                    strokeDasharray="5 4"
                    label={{
                      value: `告警 ${threshold}${unit}`,
                      fontSize: 10,
                      fill: '#f43f5e',
                      position: 'insideTopRight',
                    }}
                  />
                )}
                <Area
                  type="monotone"
                  dataKey="val"
                  stroke={isAlarm ? '#f43f5e' : '#06b6d4'}
                  strokeWidth={2.2}
                  fill="url(#tempGrad)"
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>
        <div className="space-y-2.5">
          <div
            className={`rounded-xl border p-3.5 ${
              isAlarm
                ? 'border-rose-500/30 bg-rose-500/5'
                : 'border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900'
            }`}
          >
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              当前实时读数
            </div>
            <div
              className={`mt-1 font-mono text-2xl font-bold ${
                isAlarm
                  ? 'text-rose-600 dark:text-rose-400'
                  : 'text-cyan-600 dark:text-cyan-400'
              }`}
            >
              {latestVal}
              {unit}
            </div>
            <div className="mt-1 text-[11px] text-slate-500">{tempRecord.recordNo}</div>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900">
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              在线采集点位
            </div>
            <div className="mt-1 font-mono text-2xl font-bold text-slate-900 dark:text-slate-100">
              {records.length}
            </div>
            <div className="mt-1 text-[11px] text-slate-500">当前查询样本数</div>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900">
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              告警状态记录
            </div>
            <div className="mt-1 flex items-center gap-1.5 text-sm font-semibold text-amber-600 dark:text-amber-400">
              <Activity className="h-4 w-4" />
              {summary.alert} 项待处置
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (code === 'QMS' || code === 'LIMS') {
    const passCount = records.filter((r) => /PASS|RELEASE|APPROV|DONE|OK/i.test(r.status)).length;
    const holdCount = records.filter((r) =>
      /HOLD|WAIT|TEST|REVIEW|PEND|IN_PROGRESS/i.test(r.status),
    ).length;
    const failCount = records.filter((r) => /FAIL|REJECT|CAPA|NG/i.test(r.status)).length;
    const dist = [
      { status: 'PASS 放行', count: passCount, fill: '#10b981' },
      { status: 'HOLD 待检', count: holdCount, fill: '#f59e0b' },
      { status: 'FAIL/CAPA', count: failCount, fill: '#f43f5e' },
    ];

    const numericSeries = records
      .map((r) => {
        const val = getNum(r.payload.fpy ?? r.payload.passRate ?? r.payload.value ?? r.payload.resultValue);
        if (val === null) return null;
        return { lot: r.recordNo, val };
      })
      .filter((x): x is { lot: string; val: number } => x !== null);

    return (
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="mb-3 flex items-center justify-between">
            <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              {code === 'QMS' ? '批次质量判定分布 (PASS / HOLD / FAIL)' : '实验室样品状态分布'}
            </h4>
            <span className="inline-flex items-center gap-1 rounded bg-emerald-500/15 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
              <ShieldAlert className="h-3.5 w-3.5" />
              样本 {records.length} 条
            </span>
          </div>
          <div className="h-44">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={dist} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" strokeOpacity={0.2} />
                <XAxis dataKey="status" tick={{ fontSize: 11 }} />
                <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                <Tooltip contentStyle={{ borderRadius: 8, fontSize: 12 }} />
                <Bar dataKey="count" radius={[6, 6, 0, 0]} barSize={42}>
                  {dist.map((d) => (
                    <Cell key={d.status} fill={d.fill} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="mb-3 flex items-center justify-between">
            <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              {code === 'QMS' ? 'FPY 质量指标趋势' : '检测结果数值趋势'}
            </h4>
          </div>
          {numericSeries.length >= 2 ? (
            <div className="h-44">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={numericSeries} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" strokeOpacity={0.2} />
                  <XAxis dataKey="lot" tick={{ fontSize: 10 }} />
                  <YAxis domain={['auto', 'auto']} tick={{ fontSize: 11 }} />
                  <Tooltip contentStyle={{ borderRadius: 8, fontSize: 12 }} />
                  <Area
                    type="monotone"
                    dataKey="val"
                    stroke="#10b981"
                    fill="#10b981"
                    fillOpacity={0.14}
                    strokeWidth={2}
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <div className="flex h-44 items-center justify-center rounded-lg border border-dashed border-slate-300 text-xs text-slate-400 dark:border-slate-700">
              需要至少 2 条包含 numeric fpy/passRate/resultValue 的记录以绘制趋势图
            </div>
          )}
        </div>
      </div>
    );
  }

  if (code === 'WMS' || code === 'WCS') {
    const binCards = records.map((r) => {
      const avail = getNum(r.payload.availableQty ?? r.payload.available) ?? (r.quantity ?? 0);
      const hold = getNum(r.payload.holdQty ?? r.payload.hold) ?? (/HOLD/i.test(r.status) ? r.quantity ?? 0 : 0);
      const total = getNum(r.payload.totalQty ?? r.payload.onHand) ?? avail + hold;
      const binId = String(r.payload.binCode ?? r.payload.location ?? r.recordNo);
      const route = Array.isArray(r.payload.route)
        ? r.payload.route.map((s) => String(s))
        : [];
      return {
        id: r.id,
        binId,
        label: r.title,
        total,
        avail,
        hold,
        status: r.status,
        route,
      };
    });

    const routeCard = binCards.find((b) => b.route.length > 0);

    return (
      <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Boxes className="h-4 w-4 text-cyan-600 dark:text-cyan-400" />
            <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              {code === 'WMS' ? '仓库库位库存与冻结状态分布' : '搬运设备与任务状态看板'}
            </h4>
          </div>
          <div className="flex items-center gap-2 text-[11px] text-slate-500">
            <span className="inline-flex items-center gap-1">
              <span className="h-2.5 w-2.5 rounded-sm bg-emerald-500" />
              可用
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-2.5 w-2.5 rounded-sm bg-amber-500" />
              冻结
            </span>
          </div>
        </div>
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
          {binCards.slice(0, 9).map((b) => {
            const hasHold = b.hold > 0;
            const denom = Math.max(b.total, 1);
            return (
              <div
                key={b.id}
                className={`rounded-lg border p-3 ${
                  hasHold
                    ? 'border-amber-500/40 bg-amber-500/5'
                    : 'border-slate-200 bg-slate-50/70 dark:border-slate-800 dark:bg-slate-950/50'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-xs font-bold text-slate-900 dark:text-slate-100 truncate">
                    {b.binId}
                  </span>
                  <span className="font-mono text-xs font-semibold text-cyan-600 dark:text-cyan-400 shrink-0">
                    {b.total}
                  </span>
                </div>
                <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400 truncate">
                  {b.label}
                </div>
                <div className="mt-2 flex h-2 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
                  <div className="bg-emerald-500" style={{ width: `${(b.avail / denom) * 100}%` }} />
                  {b.hold > 0 && (
                    <div className="bg-amber-500" style={{ width: `${(b.hold / denom) * 100}%` }} />
                  )}
                </div>
                <div className="mt-1.5 flex items-center justify-between text-[10px] text-slate-500 dark:text-slate-400">
                  <span>
                    可用 {b.avail} / 冻结 {b.hold}
                  </span>
                  <span className="font-mono">{b.status}</span>
                </div>
              </div>
            );
          })}
        </div>
        {code === 'WCS' && routeCard && (
          <div className="mt-3 flex flex-wrap items-center gap-2 rounded-lg border border-cyan-500/30 bg-cyan-500/5 px-3 py-2 text-xs">
            <span className="font-semibold text-cyan-700 dark:text-cyan-300">
              {routeCard.binId} 路由:
            </span>
            {routeCard.route.map((step, i) => (
              <span key={`${step}-${i}`} className="inline-flex items-center gap-1.5">
                <span className="rounded bg-cyan-500/15 px-2 py-0.5 font-medium text-cyan-700 dark:text-cyan-200">
                  {step}
                </span>
                {i < routeCard.route.length - 1 && (
                  <ArrowRight className="h-3 w-3 text-slate-400" />
                )}
              </span>
            ))}
          </div>
        )}
      </div>
    );
  }

  if (code === 'PLM') {
    const versioned = records.slice(0, 4);
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <GitCompareArrows className="h-4 w-4 text-violet-600 dark:text-violet-400" />
            <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              BOM 版本与工程变更记录概览
            </h4>
          </div>
          <span className="rounded-full bg-violet-500/15 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-violet-700 dark:text-violet-300">
            实时 {records.length} 条记录
          </span>
        </div>
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {versioned.map((rec) => (
            <div
              key={rec.id}
              className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 dark:border-slate-800 dark:bg-slate-950/50"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-xs font-bold text-slate-900 dark:text-slate-100 truncate">
                  {rec.recordNo} {rec.version ? `(${rec.version})` : ''}
                </span>
                <span className="rounded bg-slate-200 px-1.5 py-0.5 font-mono text-[10px] font-medium text-slate-700 dark:bg-slate-800 dark:text-slate-300 shrink-0">
                  {rec.status}
                </span>
              </div>
              <div className="mt-1 text-xs text-slate-600 dark:text-slate-300">{rec.title}</div>
              {rec.dueDate && (
                <div className="mt-1 text-[10px] font-mono text-slate-400">
                  生效/到期日: {rec.dueDate}
                </div>
              )}
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (code === 'MES') {
    const stepLabels = ['工单接收', '派工备料', '工序执行', '报工检验', '完工反馈'];
    const total = Math.max(records.length, 1);
    const stages = stepLabels.map((label, idx) => {
      const count = records.filter((r) => r.stepIndex === idx).length;
      const reached = records.filter((r) => r.stepIndex >= idx).length;
      return { label, count, pct: Math.round((reached / total) * 100) };
    });

    const oeeSamples = records
      .map((r) => ({
        a: getNum(r.payload.availability),
        p: getNum(r.payload.performance),
        q: getNum(r.payload.qualityRate ?? r.payload.fpy),
      }))
      .filter((s) => s.a !== null || s.p !== null || s.q !== null);

    const avg = (arr: (number | null)[]) => {
      const vals = arr.filter((x): x is number => x !== null);
      if (vals.length === 0) return null;
      return Math.round((vals.reduce((s, v) => s + v, 0) / vals.length) * 10) / 10;
    };
    const avgA = avg(oeeSamples.map((s) => s.a));
    const avgP = avg(oeeSamples.map((s) => s.p));
    const avgQ = avg(oeeSamples.map((s) => s.q));

    return (
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <div className="lg:col-span-2 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="mb-3 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Cpu className="h-4 w-4 text-orange-500" />
              <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                在制工单工序流转分布
              </h4>
            </div>
            <span className="font-mono text-xs text-slate-500">
              当前单据 {records.length} 条 · 总数量 {summary.qtySum}
            </span>
          </div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
            {stages.map((s) => (
              <div
                key={s.label}
                className="rounded-lg border border-slate-200 bg-slate-50/70 p-2.5 text-center dark:border-slate-800 dark:bg-slate-950/50"
              >
                <div className="text-[11px] font-medium text-slate-600 dark:text-slate-300">
                  {s.label}
                </div>
                <div className="mt-1.5 font-mono text-lg font-bold text-slate-900 dark:text-slate-100">
                  {s.pct}%
                </div>
                <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
                  <div className="h-full bg-orange-500" style={{ width: `${s.pct}%` }} />
                </div>
                <div className="mt-1 text-[10px] text-slate-400">{s.count} 当前停留</div>
              </div>
            ))}
          </div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900 flex flex-col justify-center gap-2.5">
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-300">
            <Gauge className="h-4 w-4 text-cyan-500" />
            OEE 三要素均值
          </div>
          {avgA === null && avgP === null && avgQ === null ? (
            <div className="text-[11px] text-slate-400">
              当前工单暂未上报 availability / performance / qualityRate 分量，可前往控制塔 KPI 弹窗查看口径。
            </div>
          ) : (
            [
              { name: '时间开动率 (A)', val: avgA, color: 'bg-cyan-500' },
              { name: '性能开动率 (P)', val: avgP, color: 'bg-blue-500' },
              { name: '一次合格率 (Q)', val: avgQ, color: 'bg-emerald-500' },
            ].map((m) => (
              <div key={m.name} className="space-y-1">
                <div className="flex justify-between text-[11px]">
                  <span className="text-slate-500 dark:text-slate-400">{m.name}</span>
                  <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                    {m.val !== null ? `${m.val}%` : '未上报'}
                  </span>
                </div>
                <div className="h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                  <div className={`h-full ${m.color}`} style={{ width: `${m.val ?? 0}%` }} />
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    );
  }

  if (code === 'SRM') {
    const onTimeQty = records
      .filter((r) => !/DELAY|HOLD|WARN|FAIL|RISK/i.test(r.status))
      .reduce((sum, r) => sum + (r.quantity ?? 0), 0);
    const delayedQty = records
      .filter((r) => /DELAY|HOLD|WARN|FAIL|RISK/i.test(r.status))
      .reduce((sum, r) => sum + (r.quantity ?? 0), 0);
    const splitData = [
      { label: '正常/准时', value: onTimeQty, fill: '#10b981' },
      { label: '延期/风险', value: delayedQty, fill: '#f59e0b' },
    ];
    return (
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <div className="lg:col-span-2 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <h4 className="mb-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
            采购交付数量实时拆分（正常 vs 延期/风险）
          </h4>
          <div className="h-36">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={splitData} layout="vertical" margin={{ left: 10, right: 24 }}>
                <CartesianGrid strokeDasharray="3 3" strokeOpacity={0.2} />
                <XAxis type="number" tick={{ fontSize: 11 }} />
                <YAxis type="category" dataKey="label" width={72} tick={{ fontSize: 11 }} />
                <Tooltip
                  formatter={(v: number) => [`${v}`, '数量']}
                  contentStyle={{ borderRadius: 8, fontSize: 12 }}
                />
                <Bar dataKey="value" radius={[0, 6, 6, 0]} barSize={24}>
                  {splitData.map((d) => (
                    <Cell key={d.label} fill={d.fill} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900 flex flex-col justify-center gap-2">
          <div className="text-xs text-slate-500">当前 PO 协同记录</div>
          <div className="font-mono text-2xl font-bold text-slate-900 dark:text-slate-100">
            {summary.total} 单
          </div>
          <div className="text-xs text-amber-600 dark:text-amber-400">
            延期/风险数量: {delayedQty}（基于实时状态统计）
          </div>
        </div>
      </div>
    );
  }

  const iconMap: Partial<Record<SystemCode, typeof CheckCircle2>> = {
    TMS: Truck,
    EAM: Wrench,
  };
  const StripIcon = iconMap[code] ?? CheckCircle2;
  const doneRate = summary.total > 0 ? Math.round((summary.done / summary.total) * 100) : 0;

  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      <div className="rounded-xl border border-slate-200 bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
          <span>在管业务单据</span>
          <StripIcon className="h-4 w-4 text-cyan-500" />
        </div>
        <div className="mt-1.5 font-mono text-2xl font-bold text-slate-900 dark:text-slate-100">
          {summary.total}
        </div>
      </div>
      <div className="rounded-xl border border-slate-200 bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900">
        <div className="text-xs text-slate-500 dark:text-slate-400">已放行/完成</div>
        <div className="mt-1.5 font-mono text-2xl font-bold text-emerald-600 dark:text-emerald-400">
          {summary.done}
        </div>
      </div>
      <div className="rounded-xl border border-slate-200 bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900">
        <div className="text-xs text-slate-500 dark:text-slate-400">预警/待处理</div>
        <div
          className={`mt-1.5 font-mono text-2xl font-bold ${
            summary.alert > 0 ? 'text-amber-600 dark:text-amber-400' : 'text-slate-400'
          }`}
        >
          {summary.alert}
        </div>
      </div>
      <div className="rounded-xl border border-slate-200 bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900">
        <div className="text-xs text-slate-500 dark:text-slate-400">
          {code === 'MDM' ? '已同步/完成占比' : '累计单据数量'}
        </div>
        <div className="mt-1.5 font-mono text-2xl font-bold text-cyan-600 dark:text-cyan-400">
          {code === 'MDM' ? `${doneRate}%` : summary.qtySum}
        </div>
      </div>
    </div>
  );
}
