import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowUpRight,
  Calculator,
  Clock,
  Database,
  Info,
  Loader2,
  Tag,
  X,
} from 'lucide-react';
import { SYSTEM_MAP } from '@omnifactory/shared';
import { api, type KpiDrilldownResult } from '../api/client';

interface KpiDrilldownModalProps {
  metricId: string | null;
  onClose: () => void;
}

export function KpiDrilldownModal({ metricId, onClose }: KpiDrilldownModalProps) {
  const [data, setData] = useState<KpiDrilldownResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!metricId) {
      setData(null);
      setError(null);
      return;
    }

    let cancelled = false;
    setLoading(true);
    setError(null);

    api
      .getKpiDrilldown(metricId)
      .then((res) => {
        if (!cancelled) setData(res);
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : '加载 KPI 审计明细失败');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [metricId]);

  useEffect(() => {
    if (!metricId) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [metricId, onClose]);

  if (!metricId) return null;

  const metric = data?.metric;
  const dataStatus =
    metric?.dataStatus ??
    (data?.isUnupdated ||
    (metric && (metric.rawValue === null || metric.value === null || Number.isNaN(metric.value)))
      ? 'unupdated'
      : metric?.value === 0
        ? 'zero_actual'
        : 'live');

  const isUnupdated = dataStatus === 'unupdated';
  const isZeroActual = dataStatus === 'zero_actual';

  const statusBadge =
    metric?.status === 'healthy'
      ? { label: '健康达标', cls: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300' }
      : metric?.status === 'warning'
        ? { label: '关注预警', cls: 'bg-amber-500/15 text-amber-700 dark:text-amber-300' }
        : { label: '严重偏离', cls: 'bg-rose-500/15 text-rose-700 dark:text-rose-300' };

  const dataStatusBadge =
    dataStatus === 'unupdated'
      ? { label: '未上报 / NULL', cls: 'bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-300' }
      : dataStatus === 'zero_actual'
        ? { label: '实测为零 / 0', cls: 'bg-amber-500/15 text-amber-700 dark:text-amber-300' }
        : { label: '实时计算 / LIVE', cls: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300' };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="kpi-drilldown-title"
      onClick={onClose}
    >
      <div
        className="w-full max-w-4xl max-h-[88vh] flex flex-col rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-700 dark:bg-slate-900 overflow-hidden of-fade-in"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-4 border-b border-slate-200 px-6 py-4 dark:border-slate-800">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded bg-cyan-500/15 px-2 py-0.5 font-mono text-[11px] font-semibold text-cyan-700 dark:text-cyan-300">
                KPI 审计下钻 · 图58
              </span>
              {metric?.formulaVersion && (
                <span className="inline-flex items-center gap-1 rounded bg-indigo-500/15 px-2 py-0.5 font-mono text-[11px] font-semibold text-indigo-700 dark:text-indigo-300">
                  <Tag className="h-3 w-3" />
                  口径 {metric.formulaVersion}
                </span>
              )}
              <span className={`rounded px-2 py-0.5 text-[11px] font-semibold ${dataStatusBadge.cls}`}>
                {dataStatusBadge.label}
              </span>
              {metric && (
                <span className={`rounded px-2 py-0.5 text-[11px] font-semibold ${statusBadge.cls}`}>
                  {statusBadge.label}
                </span>
              )}
            </div>
            <h2
              id="kpi-drilldown-title"
              className="mt-1.5 text-lg font-bold text-slate-900 dark:text-slate-100"
            >
              {metric?.name ?? `指标 ${metricId}`}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭弹窗"
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-5">
          {loading && (
            <div className="flex flex-col items-center justify-center py-16 text-slate-500">
              <Loader2 className="h-7 w-7 animate-spin text-cyan-500" />
              <p className="mt-2 text-sm">正在拉取指标口径与源头业务单据…</p>
            </div>
          )}

          {error && (
            <div className="flex items-center gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-700 dark:text-rose-300">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {!loading && !error && metric && (
            <>
              {/* Value & Target Summary */}
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-950/60">
                  <div className="text-xs text-slate-500 dark:text-slate-400">当前实测值</div>
                  {isUnupdated ? (
                    <div className="mt-1.5 flex items-center gap-2">
                      <span className="font-mono text-xl font-bold text-slate-400">
                        — (未上报)
                      </span>
                    </div>
                  ) : (
                    <div className="mt-1 font-mono text-3xl font-bold tabular-nums text-slate-900 dark:text-slate-100">
                      {metric.value}
                      <span className="ml-1 text-base font-medium text-slate-500">
                        {metric.unit}
                      </span>
                    </div>
                  )}
                  <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                    {isUnupdated
                      ? 'dataStatus=unupdated：无有效样本，不等价于 0'
                      : isZeroActual
                        ? 'dataStatus=zero_actual：已采样且真实业务值为 0'
                        : `环比变动: ${metric.delta}`}
                  </div>
                </div>

                <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-950/60">
                  <div className="text-xs text-slate-500 dark:text-slate-400">目标基准值</div>
                  <div className="mt-1 font-mono text-3xl font-bold tabular-nums text-cyan-600 dark:text-cyan-400">
                    {metric.target}
                    <span className="ml-1 text-base font-medium text-slate-500">{metric.unit}</span>
                  </div>
                  <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                    趋势方向:{' '}
                    {metric.trend === 'up' ? '上升 ↑' : metric.trend === 'down' ? '下降 ↓' : '持平 →'}
                  </div>
                </div>

                <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-950/60">
                  <div className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
                    <Clock className="h-3.5 w-3.5" />
                    计算时间与生效期
                  </div>
                  <div className="mt-2 font-mono text-xs font-semibold text-slate-900 dark:text-slate-100">
                    {new Date(metric.updatedAt).toLocaleString('zh-CN')}
                  </div>
                  {metric.effectiveFrom && (
                    <div className="mt-1 font-mono text-[11px] text-slate-500 dark:text-slate-400">
                      口径生效: {metric.effectiveFrom}
                    </div>
                  )}
                  <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                    溯源单据样本:{' '}
                    <span className="font-mono font-semibold">{data.records.length}</span> 条
                  </div>
                </div>
              </div>

              {/* Formula & Governance Note (Diagram 58) */}
              <div className="rounded-xl border border-cyan-500/30 bg-cyan-500/5 p-4 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-semibold text-cyan-800 dark:text-cyan-300">
                    <Calculator className="h-4 w-4" />
                    指标公式定义与统计口径
                  </div>
                  {metric.formulaVersion && (
                    <span className="font-mono text-[11px] text-cyan-700 dark:text-cyan-300">
                      版本 {metric.formulaVersion}
                    </span>
                  )}
                </div>
                <div className="rounded-lg bg-white/80 px-3 py-2 font-mono text-xs text-slate-800 dark:bg-slate-900/80 dark:text-slate-200 border border-slate-200/80 dark:border-slate-800">
                  {metric.formula}
                </div>
                {data.explanation && (
                  <p className="text-xs text-slate-600 dark:text-slate-300">{data.explanation}</p>
                )}
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <span className="inline-flex items-center gap-1 text-[11px] text-slate-500 dark:text-slate-400">
                    <Database className="h-3.5 w-3.5" />
                    依赖事实源系统:
                  </span>
                  {metric.requiredSystems.map((code) => {
                    const sys = SYSTEM_MAP[code];
                    return (
                      <Link
                        key={code}
                        to={`/systems/${code}`}
                        onClick={onClose}
                        className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-0.5 font-mono text-[11px] font-semibold text-slate-800 hover:border-cyan-500 hover:text-cyan-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                      >
                        <span
                          className="h-1.5 w-1.5 rounded-full"
                          style={{ backgroundColor: sys?.color ?? '#06b6d4' }}
                        />
                        {code}
                      </Link>
                    );
                  })}
                </div>
                <div className="flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                  <Info className="h-3.5 w-3.5 shrink-0 text-cyan-500" />
                  图58 口径防歧义规范：系统严格区分「unupdated（未上报/NULL）」「zero_actual（真实数值为 0）」与「live（正常实测）」，点击下方任意单据可直达源头系统核查。
                </div>
              </div>

              {/* Source Record Audit Table */}
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden">
                <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-4 py-2.5 dark:border-slate-800 dark:bg-slate-950/60">
                  <h3 className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                    贡献源头业务单据审计明细 ({data.records.length})
                  </h3>
                </div>
                {data.records.length === 0 ? (
                  <div className="py-10 text-center text-xs text-slate-400">
                    当前无关联源头单据（unupdated / 未采集数据）
                  </div>
                ) : (
                  <div className="overflow-x-auto max-h-72">
                    <table className="w-full text-left text-xs">
                      <thead className="sticky top-0 bg-slate-50 text-slate-500 dark:bg-slate-900 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                        <tr>
                          <th className="px-4 py-2 font-medium">系统</th>
                          <th className="px-4 py-2 font-medium">单据编号</th>
                          <th className="px-4 py-2 font-medium">业务摘要</th>
                          <th className="px-4 py-2 font-medium">状态</th>
                          <th className="px-4 py-2 font-medium text-right">数量</th>
                          <th className="px-4 py-2 font-medium">责任人</th>
                          <th className="px-4 py-2 font-medium text-right">操作</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                        {data.records.map((rec) => (
                          <tr
                            key={rec.id}
                            className="hover:bg-slate-50 dark:hover:bg-slate-800/40"
                          >
                            <td className="px-4 py-2.5">
                              <span
                                className="rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold text-white"
                                style={{
                                  backgroundColor: SYSTEM_MAP[rec.systemCode]?.color ?? '#334155',
                                }}
                              >
                                {rec.systemCode}
                              </span>
                            </td>
                            <td className="px-4 py-2.5 font-mono font-semibold text-slate-900 dark:text-slate-100">
                              {rec.recordNo}
                            </td>
                            <td className="px-4 py-2.5 text-slate-600 dark:text-slate-300 max-w-xs truncate">
                              {rec.title}
                            </td>
                            <td className="px-4 py-2.5">
                              <span className="rounded bg-slate-100 px-2 py-0.5 font-mono text-[10px] font-semibold text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                                {rec.status}
                              </span>
                            </td>
                            <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                              {rec.quantity !== undefined ? `${rec.quantity}${rec.unit ?? ''}` : '—'}
                            </td>
                            <td className="px-4 py-2.5 text-slate-500 dark:text-slate-400">
                              {rec.owner}
                            </td>
                            <td className="px-4 py-2.5 text-right">
                              <Link
                                to={`/systems/${rec.systemCode}`}
                                onClick={onClose}
                                className="inline-flex items-center gap-0.5 font-medium text-cyan-600 hover:text-cyan-700 dark:text-cyan-400"
                              >
                                跳转
                                <ArrowUpRight className="h-3.5 w-3.5" />
                              </Link>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
