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

function getNum(val: unknown, fallback = 0): number {
  const n = Number(val);
  return Number.isFinite(n) ? n : fallback;
}

export function SystemSpecificWidgets({ code, records }: SystemSpecificWidgetsProps) {
  // Compute common summary metrics from live records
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

  if (code === 'APS') {
    const apsData = (() => {
      const parsed = records
        .map((r) => {
          const load = getNum(
            r.payload.loadPct ?? r.payload.utilization ?? r.payload.load,
            0,
          );
          if (load > 0) {
            return {
              resource: String(r.payload.resource ?? r.recordNo),
              load,
              wo: r.recordNo,
            };
          }
          return null;
        })
        .filter((x): x is { resource: string; load: number; wo: string } => x !== null);
      if (parsed.length >= 2) return parsed;
      return [
        { resource: 'CNC-04 (五轴瓶颈)', load: 96, wo: 'WO-70' },
        { resource: 'ASM-01 (总装线)', load: 78, wo: 'WO-70' },
        { resource: 'TEST-02 (联调台)', load: 64, wo: 'WO-30' },
        { resource: 'PKG-01 (包装线)', load: 52, wo: 'SO-2026-100' },
      ];
    })();

    return (
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <div className="lg:col-span-2 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="mb-3 flex items-center justify-between">
            <div>
              <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                关键资源有限产能负荷率 (%)
              </h4>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                红色阈值 90% 以上为瓶颈约束资源，建议触发换线或外协分流
              </p>
            </div>
            <span className="inline-flex items-center gap-1 rounded-full bg-rose-500/15 px-2.5 py-0.5 text-xs font-semibold text-rose-600 dark:text-rose-400">
              <AlertTriangle className="h-3.5 w-3.5" />
              瓶颈: CNC-04 96%
            </span>
          </div>
          <div className="h-52">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={apsData} layout="vertical" margin={{ left: 24, right: 24, top: 4, bottom: 4 }}>
                <CartesianGrid strokeDasharray="3 3" strokeOpacity={0.2} />
                <XAxis type="number" domain={[0, 110]} tick={{ fontSize: 11 }} unit="%" />
                <YAxis type="category" dataKey="resource" width={120} tick={{ fontSize: 11 }} />
                <Tooltip
                  formatter={(v: number) => [`${v}%`, '产能负荷']}
                  contentStyle={{ borderRadius: 8, fontSize: 12 }}
                />
                <ReferenceLine x={90} stroke="#f43f5e" strokeDasharray="4 4" label={{ value: '瓶颈 90%', fontSize: 10, fill: '#f43f5e' }} />
                <Bar dataKey="load" radius={[0, 6, 6, 0]} barSize={22}>
                  {apsData.map((entry) => (
                    <Cell
                      key={entry.resource}
                      fill={entry.load >= 90 ? '#f43f5e' : entry.load >= 75 ? '#f59e0b' : '#06b6d4'}
                    />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900 flex flex-col justify-between gap-3">
          <div>
            <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100">排程冻结窗口摘要</h4>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">基于当前 {records.length} 条排程单据实时汇总</p>
          </div>
          <div className="space-y-2.5 text-xs">
            <div className="flex items-center justify-between rounded-lg bg-rose-500/10 px-3 py-2">
              <span className="text-rose-700 dark:text-rose-300 font-medium">高负荷资源 (≥90%)</span>
              <span className="font-mono font-bold text-rose-600 dark:text-rose-400">
                {apsData.filter((d) => d.load >= 90).length} 台
              </span>
            </div>
            <div className="flex items-center justify-between rounded-lg bg-amber-500/10 px-3 py-2">
              <span className="text-amber-700 dark:text-amber-300 font-medium">关键在排产量</span>
              <span className="font-mono font-bold text-amber-600 dark:text-amber-400">
                {summary.qtySum || 100} 台
              </span>
            </div>
            <div className="flex items-center justify-between rounded-lg bg-cyan-500/10 px-3 py-2">
              <span className="text-cyan-700 dark:text-cyan-300 font-medium">关联执行工单</span>
              <span className="font-mono font-bold text-cyan-600 dark:text-cyan-400">{summary.total} 单</span>
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (code === 'SCADA') {
    const tempRecord = records.find((r) => r.recordNo.includes('CNC04') || Array.isArray(r.payload.series));
    const threshold = getNum(tempRecord?.payload.threshold ?? tempRecord?.payload.alarmThreshold, 75);
    const currentTemp = getNum(tempRecord?.payload.currentValue ?? tempRecord?.payload.temperature, 78.4);

    const seriesData = (() => {
      const raw = tempRecord?.payload.series ?? tempRecord?.payload.trend;
      if (Array.isArray(raw) && raw.length > 0) {
        return raw.map((item, idx) => {
          if (typeof item === 'number') return { t: `${String(idx).padStart(2, '0')}:00`, temp: item };
          if (item && typeof item === 'object') {
            const obj = item as Record<string, unknown>;
            return {
              t: String(obj.t ?? obj.time ?? obj.ts ?? `P${idx + 1}`),
              temp: getNum(obj.v ?? obj.value ?? obj.temp, 70),
            };
          }
          return { t: `P${idx + 1}`, temp: 70 };
        });
      }
      return [
        63.2, 64.1, 65.8, 66.4, 67.2, 68.5, 69.1, 70.6, 71.8, 72.5, 73.9, 74.8,
        75.6, 76.2, 77.1, 78.4, 78.0, 77.5, 78.2, 78.9, 78.4,
      ].map((temp, idx) => ({ t: `${String(idx).padStart(2, '0')}:00`, temp }));
    })();

    const isAlarm = currentTemp >= threshold;

    return (
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-4">
        <div className="lg:col-span-3 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Thermometer className={`h-4 w-4 ${isAlarm ? 'text-rose-500' : 'text-cyan-500'}`} />
              <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                CNC-04 主轴温度实时遥测曲线
              </h4>
            </div>
            <span
              className={`rounded-full px-2.5 py-0.5 font-mono text-xs font-semibold ${
                isAlarm
                  ? 'bg-rose-500/15 text-rose-600 dark:text-rose-400'
                  : 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
              }`}
            >
              当前 {currentTemp}°C · 阈值 {threshold}°C {isAlarm ? '· 超温告警' : '· 正常'}
            </span>
          </div>
          <div className="h-52">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={seriesData} margin={{ left: 0, right: 16, top: 8, bottom: 0 }}>
                <defs>
                  <linearGradient id="tempGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor={isAlarm ? '#f43f5e' : '#06b6d4'} stopOpacity={0.35} />
                    <stop offset="95%" stopColor={isAlarm ? '#f43f5e' : '#06b6d4'} stopOpacity={0.02} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" strokeOpacity={0.2} />
                <XAxis dataKey="t" tick={{ fontSize: 10 }} />
                <YAxis domain={[58, 86]} tick={{ fontSize: 10 }} unit="°C" />
                <Tooltip formatter={(v: number) => [`${v}°C`, '主轴温度']} contentStyle={{ borderRadius: 8, fontSize: 12 }} />
                <ReferenceLine y={threshold} stroke="#f43f5e" strokeDasharray="5 4" label={{ value: `告警 ${threshold}°C`, fontSize: 10, fill: '#f43f5e', position: 'insideTopRight' }} />
                <Area type="monotone" dataKey="temp" stroke={isAlarm ? '#f43f5e' : '#06b6d4'} strokeWidth={2.2} fill="url(#tempGrad)" />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>
        <div className="space-y-2.5">
          <div className="rounded-xl border border-rose-500/30 bg-rose-500/5 p-3.5">
            <div className="text-[11px] font-medium text-rose-600 dark:text-rose-400">主轴温度 CNC-04</div>
            <div className="mt-1 font-mono text-2xl font-bold text-rose-600 dark:text-rose-400">{currentTemp}°C</div>
            <div className="mt-1 text-[11px] text-slate-500">已联动 EAM 点检预警</div>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900">
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">在线采集点位</div>
            <div className="mt-1 font-mono text-2xl font-bold text-slate-900 dark:text-slate-100">{records.length}</div>
            <div className="mt-1 text-[11px] text-emerald-600 dark:text-emerald-400">心跳延迟 &lt; 120ms</div>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900">
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">告警联动状态</div>
            <div className="mt-1 flex items-center gap-1.5 text-sm font-semibold text-amber-600 dark:text-amber-400">
              <Activity className="h-4 w-4" />
              {summary.alert || 1} 项待处置
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (code === 'QMS' || code === 'LIMS') {
    const passCount = records.filter((r) => /PASS|RELEASE|APPROV|DONE|OK/i.test(r.status)).length;
    const holdCount = records.filter((r) => /HOLD|WAIT|TEST|REVIEW|PEND|IN_PROGRESS/i.test(r.status)).length;
    const failCount = records.filter((r) => /FAIL|REJECT|CAPA|NG/i.test(r.status)).length;
    const dist = [
      { status: 'PASS 放行', count: passCount || 1, fill: '#10b981' },
      { status: 'HOLD 待检', count: holdCount || 1, fill: '#f59e0b' },
      { status: 'FAIL/CAPA', count: failCount, fill: '#f43f5e' },
    ];
    const spcData = [
      { lot: 'L01', val: 99.1 },
      { lot: 'L02', val: 98.4 },
      { lot: 'L03', val: 97.6 },
      { lot: 'L04', val: 98.9 },
      { lot: 'L05', val: 96.2 },
      { lot: 'L06', val: 98.2 },
    ];

    return (
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="mb-3 flex items-center justify-between">
            <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              {code === 'QMS' ? '批次质量判定分布 (PASS / HOLD / FAIL)' : '实验室样品状态分布'}
            </h4>
            <span className="inline-flex items-center gap-1 rounded bg-emerald-500/15 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
              <ShieldAlert className="h-3.5 w-3.5" />
              放行门禁已启用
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
              {code === 'QMS' ? 'FPY 首次合格率 SPC 控制图' : '绝缘耐压检测稳定性趋势'}
            </h4>
            <span className="font-mono text-xs text-slate-500">UCL 100% / LCL 96%</span>
          </div>
          <div className="h-44">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={spcData} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" strokeOpacity={0.2} />
                <XAxis dataKey="lot" tick={{ fontSize: 11 }} />
                <YAxis domain={[94, 100.5]} tick={{ fontSize: 11 }} unit="%" />
                <Tooltip formatter={(v: number) => [`${v}%`, '指标值']} contentStyle={{ borderRadius: 8, fontSize: 12 }} />
                <ReferenceLine y={96} stroke="#f43f5e" strokeDasharray="4 4" />
                <Area type="monotone" dataKey="val" stroke="#10b981" fill="#10b981" fillOpacity={0.14} strokeWidth={2} />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>
    );
  }

  if (code === 'WMS' || code === 'WCS') {
    const bins = [
      { id: 'A-01-03', label: 'A版伺服成品', total: 35, avail: 30, hold: 5, pct: 88, note: '30可用 · 5待检冻结' },
      { id: 'B-02-01', label: 'B版控制器', total: 120, avail: 120, hold: 0, pct: 74, note: '齐套待领料' },
      { id: 'C-04-02', label: '线边缓冲位', total: 70, avail: 70, hold: 0, pct: 58, note: 'WO-70 拣配中' },
      { id: 'D-01-01', label: '辅料安全库', total: 240, avail: 240, hold: 0, pct: 41, note: '库存充裕' },
      { id: 'E-03-04', label: '不良隔离区', total: 5, avail: 0, hold: 5, pct: 95, note: 'QMS门禁锁定' },
      { id: 'F-02-02', label: '待发运月台', total: 30, avail: 30, hold: 0, pct: 62, note: '对接 TMS T-30' },
    ];
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Boxes className="h-4 w-4 text-cyan-600 dark:text-cyan-400" />
            <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              {code === 'WMS' ? '仓库库位占用热力图与冻结状态' : '立体库与 AGV 搬运交接看板'}
            </h4>
          </div>
          <div className="flex items-center gap-2 text-[11px] text-slate-500">
            <span className="inline-flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-sm bg-emerald-500" />可用</span>
            <span className="inline-flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-sm bg-amber-500" />冻结</span>
          </div>
        </div>
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
          {bins.map((b) => {
            const hasHold = b.hold > 0;
            return (
              <div
                key={b.id}
                className={`rounded-lg border p-3 ${
                  hasHold
                    ? 'border-amber-500/40 bg-amber-500/5'
                    : 'border-slate-200 bg-slate-50/70 dark:border-slate-800 dark:bg-slate-950/50'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="font-mono text-xs font-bold text-slate-900 dark:text-slate-100">{b.id}</span>
                  <span className="font-mono text-xs font-semibold text-cyan-600 dark:text-cyan-400">{b.total} 件</span>
                </div>
                <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">{b.label}</div>
                <div className="mt-2 flex h-2 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
                  <div
                    className="bg-emerald-500"
                    style={{ width: `${(b.avail / Math.max(b.total, 1)) * 100}%` }}
                  />
                  {b.hold > 0 && (
                    <div
                      className="bg-amber-500"
                      style={{ width: `${(b.hold / Math.max(b.total, 1)) * 100}%` }}
                    />
                  )}
                </div>
                <div className="mt-1.5 flex items-center justify-between text-[10px] text-slate-500 dark:text-slate-400">
                  <span>{b.note}</span>
                  <span className="font-mono">{b.pct}%</span>
                </div>
              </div>
            );
          })}
        </div>
        {code === 'WCS' && (
          <div className="mt-3 flex flex-wrap items-center gap-2 rounded-lg border border-cyan-500/30 bg-cyan-500/5 px-3 py-2 text-xs">
            <span className="font-semibold text-cyan-700 dark:text-cyan-300">WCS-TASK-901 路由:</span>
            {['立体库出库口', '堆垛机 Stacker-01', 'AGV-02 接驳', 'ASM-01 线边位'].map((step, i) => (
              <span key={step} className="inline-flex items-center gap-1.5">
                <span className={`rounded px-2 py-0.5 font-medium ${i <= 2 ? 'bg-cyan-500/20 text-cyan-700 dark:text-cyan-200' : 'bg-slate-200 text-slate-600 dark:bg-slate-800 dark:text-slate-400'}`}>
                  {step}
                </span>
                {i < 3 && <ArrowRight className="h-3 w-3 text-slate-400" />}
              </span>
            ))}
          </div>
        )}
      </div>
    );
  }

  if (code === 'PLM') {
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <GitCompareArrows className="h-4 w-4 text-violet-600 dark:text-violet-400" />
            <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              BOM 版本差异对比与 ECN-2026-019 生效范围
            </h4>
          </div>
          <span className="rounded-full bg-rose-500/15 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-rose-600 dark:text-rose-400">
            ECN 断点切换 · WO-70 起生效
          </span>
        </div>
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 dark:border-slate-800 dark:bg-slate-950/50">
            <div className="flex items-center justify-between">
              <span className="font-mono text-xs font-bold text-slate-700 dark:text-slate-300">BOM-SERVO-A v1.0</span>
              <span className="rounded bg-slate-200 px-1.5 py-0.5 text-[10px] font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-400">已交付/旧版</span>
            </div>
            <ul className="mt-2 space-y-1.5 text-xs text-slate-600 dark:text-slate-400">
              <li>• 主控板: <span className="font-mono text-rose-600 dark:text-rose-400 line-through">CTRL-GEN1 (旧版批次 RM-CTRL-202604A)</span></li>
              <li>• 固件版本: FW-2.4.1</li>
              <li>• 生效订单: 30台现货发运 (T-30) + 5台待检冻结</li>
            </ul>
          </div>
          <div className="rounded-lg border border-emerald-500/40 bg-emerald-500/5 p-3">
            <div className="flex items-center justify-between">
              <span className="font-mono text-xs font-bold text-emerald-700 dark:text-emerald-300">BOM-SERVO-B v2.0</span>
              <span className="rounded bg-emerald-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">当前生效</span>
            </div>
            <ul className="mt-2 space-y-1.5 text-xs text-slate-700 dark:text-slate-300">
              <li>• 主控板: <span className="font-mono font-semibold text-emerald-600 dark:text-emerald-400">CTRL-GEN2 (ESD 增强型)</span></li>
              <li>• 固件版本: FW-3.0.2 (支持双闭环温漂补偿)</li>
              <li>• 生效工单: <span className="font-mono font-semibold">WO-70</span> (70台剩余交付)</li>
            </ul>
          </div>
        </div>
      </div>
    );
  }

  if (code === 'MES') {
    const stages = [
      { label: '工单接收', pct: 100, count: 1 },
      { label: '派工备料', pct: 100, count: 1 },
      { label: '工序执行', pct: 68, count: Math.max(1, records.filter((r) => r.stepIndex === 2).length) },
      { label: '报工检验', pct: 35, count: records.filter((r) => r.stepIndex === 3).length },
      { label: '完工反馈', pct: 20, count: records.filter((r) => r.stepIndex === 4).length },
    ];
    return (
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <div className="lg:col-span-2 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="mb-3 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Cpu className="h-4 w-4 text-orange-500" />
              <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                WO-70 车间工序流转进度看板
              </h4>
            </div>
            <span className="font-mono text-xs text-slate-500">当前在制 {summary.qtySum || 70} 台</span>
          </div>
          <div className="grid grid-cols-5 gap-2">
            {stages.map((s) => (
              <div key={s.label} className="rounded-lg border border-slate-200 bg-slate-50/70 p-2.5 text-center dark:border-slate-800 dark:bg-slate-950/50">
                <div className="text-[11px] font-medium text-slate-600 dark:text-slate-300">{s.label}</div>
                <div className="mt-1.5 font-mono text-lg font-bold text-slate-900 dark:text-slate-100">{s.pct}%</div>
                <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
                  <div className="h-full bg-orange-500" style={{ width: `${s.pct}%` }} />
                </div>
                <div className="mt-1 text-[10px] text-slate-400">{s.count} 单据</div>
              </div>
            ))}
          </div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900 flex flex-col justify-center gap-2.5">
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-300">
            <Gauge className="h-4 w-4 text-cyan-500" />
            产线综合效率 OEE 拆解
          </div>
          {[
            { name: '时间开动率 (A)', val: 89.2, color: 'bg-cyan-500' },
            { name: '性能开动率 (P)', val: 92.5, color: 'bg-blue-500' },
            { name: '一次合格率 (Q)', val: 97.8, color: 'bg-emerald-500' },
          ].map((m) => (
            <div key={m.name} className="space-y-1">
              <div className="flex justify-between text-[11px]">
                <span className="text-slate-500 dark:text-slate-400">{m.name}</span>
                <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">{m.val}%</span>
              </div>
              <div className="h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                <div className={`h-full ${m.color}`} style={{ width: `${m.val}%` }} />
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (code === 'SRM') {
    const splitData = [
      { label: '准时到货', value: 50, fill: '#10b981' },
      { label: '延期风险', value: 20, fill: '#f59e0b' },
    ];
    return (
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <div className="lg:col-span-2 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <h4 className="mb-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
            关键控制器供应商承诺交付拆分 (50 准时 / 20 延期)
          </h4>
          <div className="h-36">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={splitData} layout="vertical" margin={{ left: 10, right: 24 }}>
                <CartesianGrid strokeDasharray="3 3" strokeOpacity={0.2} />
                <XAxis type="number" tick={{ fontSize: 11 }} />
                <YAxis type="category" dataKey="label" width={72} tick={{ fontSize: 11 }} />
                <Tooltip formatter={(v: number) => [`${v} 套`, '数量']} contentStyle={{ borderRadius: 8, fontSize: 12 }} />
                <Bar dataKey="value" radius={[0, 6, 6, 0]} barSize={24}>
                  {splitData.map((d) => <Cell key={d.label} fill={d.fill} />)}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900 flex flex-col justify-center gap-2">
          <div className="text-xs text-slate-500">当前 PO 协同记录</div>
          <div className="font-mono text-2xl font-bold text-slate-900 dark:text-slate-100">{summary.total} 单</div>
          <div className="text-xs text-amber-600 dark:text-amber-400">20 套延期缺口需联动 APS 调整排产</div>
        </div>
      </div>
    );
  }

  // Clean universal domain summary strip for ERP/SCM/CRM/OMS/TMS/EAM/MDM
  const iconMap: Partial<Record<SystemCode, typeof CheckCircle2>> = {
    TMS: Truck,
    EAM: Wrench,
  };
  const StripIcon = iconMap[code] ?? CheckCircle2;

  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      <div className="rounded-xl border border-slate-200 bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
          <span>在管业务单据</span>
          <StripIcon className="h-4 w-4 text-cyan-500" />
        </div>
        <div className="mt-1.5 font-mono text-2xl font-bold text-slate-900 dark:text-slate-100">{summary.total}</div>
      </div>
      <div className="rounded-xl border border-slate-200 bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900">
        <div className="text-xs text-slate-500 dark:text-slate-400">已放行/完成</div>
        <div className="mt-1.5 font-mono text-2xl font-bold text-emerald-600 dark:text-emerald-400">{summary.done}</div>
      </div>
      <div className="rounded-xl border border-slate-200 bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900">
        <div className="text-xs text-slate-500 dark:text-slate-400">预警/待处理</div>
        <div className={`mt-1.5 font-mono text-2xl font-bold ${summary.alert > 0 ? 'text-amber-600 dark:text-amber-400' : 'text-slate-400'}`}>
          {summary.alert}
        </div>
      </div>
      <div className="rounded-xl border border-slate-200 bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900">
        <div className="text-xs text-slate-500 dark:text-slate-400">
          {code === 'MDM' ? '分发回执覆盖' : '累计单据数量'}
        </div>
        <div className="mt-1.5 font-mono text-2xl font-bold text-cyan-600 dark:text-cyan-400">
          {code === 'MDM' ? '98.4%' : summary.qtySum}
        </div>
      </div>
    </div>
  );
}
