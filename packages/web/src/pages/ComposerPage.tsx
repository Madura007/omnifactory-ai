import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  AlertCircle,
  AlertTriangle,
  ArrowUpRight,
  Check,
  CheckCircle2,
  FileText,
  Info,
  Layers,
  Loader2,
  Lock,
  Plus,
  RotateCcw,
  ShieldCheck,
} from 'lucide-react';
import {
  SYSTEM_CODES,
  SYSTEM_GROUPS,
  type SystemCode,
  type SystemGroup,
} from '@omnifactory/shared';
import { usePlatform } from '../context/PlatformContext';
import { SystemTopologyGraph } from '../components/SystemTopologyGraph';

const GROUP_ORDER: SystemGroup[] = ['planning', 'commercial', 'shopfloor', 'logistics', 'quality'];

function formatCny(v: number) {
  return `¥${v.toLocaleString('zh-CN')}`;
}

export function ComposerPage() {
  const {
    hasPermission,
    config,
    governance,
    presets,
    systems,
    activeSystems,
    saving,
    error,
    errorRequestId,
    applyPreset,
    toggleSystem,
    updateSystems,
  } = usePlatform();
  const navigate = useNavigate();
  const [presetCategory, setPresetCategory] = useState<
    'all' | 'production_mode' | 'maturity_stage'
  >('all');

  const canWriteWorkspace = hasPermission('workspace:write');
  const canApplyPreset = hasPermission('workspace:preset') || canWriteWorkspace;

  const activeSet = useMemo(() => new Set<SystemCode>(activeSystems), [activeSystems]);

  const filteredPresets = useMemo(() => {
    if (presetCategory === 'all') return presets;
    return presets.filter((p) => p.category === presetCategory);
  }, [presets, presetCategory]);

  const groupedSystems = useMemo(
    () =>
      GROUP_ORDER.map((groupKey) => ({
        meta: SYSTEM_GROUPS[groupKey],
        items: systems.filter((s) => s.group === groupKey),
      })),
    [systems],
  );

  const handleAddRecommended = async (codes: SystemCode[]) => {
    if (!canWriteWorkspace) return;
    const merged = Array.from(new Set<SystemCode>([...activeSystems, ...codes]));
    await updateSystems(merged, null);
  };

  const quote = governance?.quote;
  const fallbackCount = governance?.sotRules.filter((r) => r.isFallback).length ?? 0;
  const criticalCount = governance?.warnings.filter((w) => w.severity === 'critical').length ?? 0;

  return (
    <div className="space-y-6">
      {/* Header */}
      <section className="of-surface rounded-xl p-5">
        <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
          <div>
            <div className="mb-1 flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1 rounded-full border border-cyan-500/30 bg-cyan-500/10 px-2.5 py-0.5 text-[11px] font-medium text-sky-700 dark:text-cyan-300">
                <Layers className="h-3 w-3" />
                模块化系统编排器
              </span>
              {!canWriteWorkspace && (
                <span className="inline-flex items-center gap-1 rounded-full border border-amber-500/30 bg-amber-500/10 px-2.5 py-0.5 text-[11px] font-medium text-amber-600 dark:text-amber-400">
                  <Lock className="h-3 w-3" />
                  只读浏览（需管理员权限调整组合）
                </span>
              )}
              {saving && (
                <span className="flex items-center gap-1 text-[11px] text-amber-500">
                  <Loader2 className="h-3 w-3 animate-spin" />
                  实时保存并重算治理边界…
                </span>
              )}
            </div>
            <h1 className="text-xl font-semibold tracking-tight text-[var(--of-text)]">
              按生产模式与成熟度自由组合 16 套工业系统
            </h1>
            <p className="mt-1 text-xs text-[var(--of-text-muted)]">
              勾选任意模块后，拓扑连线、SOT 主源兜底关系（Diagram 44）、AI
              工具作用域与售前测算价格会实时同步重算。
            </p>
          </div>
          {canWriteWorkspace && (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void updateSystems([...SYSTEM_CODES], 'FULL_SUITE')}
                className="rounded-lg border border-[var(--of-border-strong)] bg-[var(--of-surface-elevated)] px-3 py-1.5 text-xs font-medium text-[var(--of-text)] hover:border-cyan-500/50"
              >
                全选 16 套
              </button>
              <button
                type="button"
                onClick={() => void applyPreset('STAGE_PILOT')}
                className="flex items-center gap-1 rounded-lg border border-[var(--of-border-strong)] bg-[var(--of-surface-elevated)] px-3 py-1.5 text-xs font-medium text-[var(--of-text)] hover:border-amber-500/50"
              >
                <RotateCcw className="h-3 w-3" />
                重置为试点 4 套
              </button>
            </div>
          )}
        </div>

        {error && (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-600 dark:text-rose-300">
            <span>{error}</span>
            {errorRequestId && (
              <span className="font-mono text-[10px] opacity-80">Request ID: {errorRequestId}</span>
            )}
          </div>
        )}

        {/* 9 Preset Templates */}
        <div className="mt-5 border-t border-[var(--of-border)] pt-4">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-semibold text-[var(--of-text)]">
              一键组合预设模板（{presets.length} 套行业与阶段方案）
            </span>
            <div className="flex items-center gap-1 rounded-lg border border-[var(--of-border)] bg-[var(--of-bg-subtle)] p-0.5 text-[11px]">
              {[
                { id: 'all', label: '全部 (9)' },
                { id: 'production_mode', label: '生产模式 (6)' },
                { id: 'maturity_stage', label: '成熟度阶段 (3)' },
              ].map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() =>
                    setPresetCategory(tab.id as 'all' | 'production_mode' | 'maturity_stage')
                  }
                  className={`rounded-md px-2.5 py-1 font-medium transition-colors ${
                    presetCategory === tab.id
                      ? 'bg-[var(--of-surface)] text-[var(--of-text)] shadow-sm'
                      : 'text-[var(--of-text-dim)] hover:text-[var(--of-text)]'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
            {filteredPresets.map((preset) => {
              const isSelected = config?.activePresetId === preset.id;
              return (
                <button
                  key={preset.id}
                  type="button"
                  disabled={!canApplyPreset}
                  onClick={() => void applyPreset(preset.id)}
                  className={`flex flex-col justify-between rounded-xl border p-3 text-left transition-all disabled:cursor-not-allowed disabled:opacity-65 ${
                    isSelected
                      ? 'border-[var(--of-accent-border)] bg-[var(--of-accent-soft)] ring-1 ring-[var(--of-accent-border)]'
                      : 'border-[var(--of-border)] bg-[var(--of-surface-elevated)] hover:border-[var(--of-border-strong)]'
                  }`}
                >
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-[10px] font-semibold text-sky-600 dark:text-cyan-400">
                        {preset.id}
                      </span>
                      <span className="tabular-nums rounded bg-[var(--of-surface)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--of-text-muted)]">
                        {preset.systems.length} 套
                      </span>
                    </div>
                    <div className="mt-1 text-xs font-semibold text-[var(--of-text)]">
                      {preset.name}
                    </div>
                    <p className="mt-1 line-clamp-2 text-[11px] text-[var(--of-text-dim)]">
                      {preset.description}
                    </p>
                  </div>
                  <div className="mt-2 flex items-center justify-between text-[10px] text-[var(--of-text-dim)]">
                    <span>入口: {preset.orderEntryPoint}</span>
                    {isSelected && (
                      <span className="flex items-center gap-0.5 font-medium text-sky-700 dark:text-cyan-300">
                        <Check className="h-3 w-3" />
                        当前
                      </span>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      </section>

      {/* Main Composer Grid + Sticky Quote Estimator */}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
        <div className="space-y-6 xl:col-span-9">
          {governance && governance.warnings.length > 0 && (
            <section className="space-y-2">
              {governance.warnings.map((w) => {
                const style =
                  w.severity === 'critical'
                    ? 'border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300'
                    : w.severity === 'warning'
                      ? 'border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300'
                      : 'border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-cyan-300';
                const Icon =
                  w.severity === 'critical'
                    ? AlertCircle
                    : w.severity === 'warning'
                      ? AlertTriangle
                      : Info;
                return (
                  <div
                    key={w.code}
                    className={`flex flex-col justify-between gap-2 rounded-xl border px-4 py-3 text-xs sm:flex-row sm:items-center ${style}`}
                  >
                    <div className="flex items-start gap-2.5">
                      <Icon className="mt-0.5 h-4 w-4 shrink-0" />
                      <div>
                        <span className="mr-2 font-mono text-[10px] font-semibold opacity-80">
                          {w.code}
                        </span>
                        <span>{w.message}</span>
                      </div>
                    </div>
                    {canWriteWorkspace &&
                      w.recommendedSystems &&
                      w.recommendedSystems.length > 0 && (
                        <button
                          type="button"
                          onClick={() => void handleAddRecommended(w.recommendedSystems!)}
                          className="flex shrink-0 items-center gap-1 rounded-md border border-current/30 bg-[var(--of-surface)] px-2.5 py-1 text-[11px] font-medium hover:opacity-90"
                        >
                          <Plus className="h-3 w-3" />
                          补齐 {w.recommendedSystems.join(' / ')}
                        </button>
                      )}
                  </div>
                );
              })}
            </section>
          )}

          {/* 16-System Interactive Selector Grid */}
          <section className="of-surface rounded-xl p-5">
            <div className="mb-4 flex items-center justify-between">
              <div>
                <h2 className="text-sm font-semibold text-[var(--of-text)]">
                  16 套工业域模块库
                  {canWriteWorkspace ? '（点击卡片即时启停）' : '（当前为只读视图）'}
                </h2>
                <p className="text-[11px] text-[var(--of-text-dim)]">
                  按 5 大工业业务域分组，右上角按钮可直接跳转至对应系统的实时台账工作台
                </p>
              </div>
              <span className="tabular-nums font-mono text-xs font-semibold text-sky-600 dark:text-cyan-400">
                已选 {activeSystems.length} / 16
              </span>
            </div>

            <div className="space-y-5">
              {groupedSystems.map(({ meta, items }) => (
                <div key={meta.id}>
                  <div className="mb-2 flex items-center gap-2 text-xs font-semibold text-[var(--of-text)]">
                    <span
                      className="h-2.5 w-2.5 rounded-full"
                      style={{ backgroundColor: meta.color }}
                    />
                    <span>{meta.name}</span>
                    <span className="font-normal text-[var(--of-text-dim)]">
                      {meta.description}
                    </span>
                  </div>

                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                    {items.map((sys) => {
                      const enabled = activeSet.has(sys.code);
                      return (
                        <div
                          key={sys.code}
                          onClick={() => {
                            if (canWriteWorkspace) void toggleSystem(sys.code);
                          }}
                          role={canWriteWorkspace ? 'button' : undefined}
                          tabIndex={canWriteWorkspace ? 0 : undefined}
                          onKeyDown={(e) => {
                            if (canWriteWorkspace && (e.key === 'Enter' || e.key === ' ')) {
                              e.preventDefault();
                              void toggleSystem(sys.code);
                            }
                          }}
                          className={`group relative flex flex-col justify-between rounded-xl border p-3.5 transition-all ${
                            canWriteWorkspace ? 'cursor-pointer' : 'cursor-default'
                          } ${
                            enabled
                              ? 'border-[var(--of-accent-border)] bg-[var(--of-accent-soft)]'
                              : 'border-[var(--of-border)] bg-[var(--of-surface-elevated)] opacity-75 hover:opacity-100'
                          }`}
                        >
                          <div>
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex items-center gap-2">
                                <span
                                  className={`flex h-4 w-4 items-center justify-center rounded border text-[10px] ${
                                    enabled
                                      ? 'border-cyan-500 bg-cyan-600 text-white'
                                      : 'border-[var(--of-border-strong)] bg-[var(--of-surface)]'
                                  }`}
                                >
                                  {enabled && <Check className="h-3 w-3" />}
                                </span>
                                <span
                                  className="rounded px-1.5 py-0.5 font-mono text-[11px] font-bold"
                                  style={{
                                    backgroundColor: `${sys.color}22`,
                                    color: sys.color,
                                  }}
                                >
                                  {sys.code}
                                </span>
                              </div>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  navigate(`/systems/${sys.code}`);
                                }}
                                className="rounded p-1 text-[var(--of-text-dim)] hover:bg-[var(--of-surface)] hover:text-cyan-500"
                                title={`打开 ${sys.code} 工作台`}
                              >
                                <ArrowUpRight className="h-3.5 w-3.5" />
                              </button>
                            </div>
                            <div className="mt-2 text-xs font-semibold text-[var(--of-text)]">
                              {sys.name}
                            </div>
                            <p className="mt-1 line-clamp-2 text-[11px] text-[var(--of-text-dim)]">
                              {sys.tagline}
                            </p>
                          </div>
                          <div className="mt-2.5 flex items-center justify-between border-t border-[var(--of-border)] pt-2 font-mono text-[10px] text-[var(--of-text-dim)]">
                            <span>参考 {formatCny(sys.annualBasePriceCny)}/年</span>
                            <span>{sys.implementationDays} 人日</span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          </section>

          {/* Interactive Architecture Topology Graph */}
          {governance && (
            <section className="of-surface rounded-xl p-5">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-semibold text-[var(--of-text)]">
                    实时系统集成拓扑图（Active / Fallback / Inactive）
                  </h2>
                  <p className="text-[11px] text-[var(--of-text-dim)]">
                    悬停节点高亮上下游链路；双击或使用快捷按钮进入系统工作台
                  </p>
                </div>
                <span className="font-mono text-[11px] text-[var(--of-text-dim)]">
                  实线激活 {governance.links.filter((l) => l.status === 'active').length} · 虚线兜底{' '}
                  {governance.links.filter((l) => l.status === 'fallback').length}
                </span>
              </div>
              <SystemTopologyGraph
                selectedSystems={activeSystems}
                governance={governance}
                onToggleSystem={canWriteWorkspace ? (code) => void toggleSystem(code) : undefined}
                onOpenSystem={(code) => navigate(`/systems/${code}`)}
              />
            </section>
          )}

          {/* Diagram 44: SOT Ownership Matrix */}
          {governance && (
            <section className="of-surface rounded-xl p-5">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-semibold text-[var(--of-text)]">
                    SOT 主源职责边界与防多头治理矩阵（Diagram 44）
                  </h2>
                  <p className="text-[11px] text-[var(--of-text-dim)]">
                    明确 10 大核心数据域的唯一写入主源；当主源系统未部署时自动计算兜底托管系统
                  </p>
                </div>
                <span
                  className={`rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${
                    fallbackCount === 0
                      ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                      : 'border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-400'
                  }`}
                >
                  {fallbackCount === 0 ? '全部主源域直管' : `${fallbackCount} 域兜底托管`}
                </span>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-[var(--of-border)] text-[11px] text-[var(--of-text-dim)]">
                      <th className="py-2 pr-3 font-medium">数据与责任域</th>
                      <th className="px-3 py-2 font-medium">理想主源</th>
                      <th className="px-3 py-2 font-medium">当前生效主源</th>
                      <th className="px-3 py-2 font-medium">状态</th>
                      <th className="py-2 pl-3 font-medium">职责边界说明</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--of-border)]">
                    {governance.sotRules.map((rule) => (
                      <tr key={rule.domainId} className="hover:bg-[var(--of-surface-elevated)]">
                        <td className="py-2.5 pr-3 font-medium whitespace-nowrap text-[var(--of-text)]">
                          {rule.domainName}
                        </td>
                        <td className="px-3 py-2.5 whitespace-nowrap">
                          <span className="rounded bg-[var(--of-bg-subtle)] px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[var(--of-text-muted)]">
                            {rule.primaryOwner}
                          </span>
                        </td>
                        <td className="px-3 py-2.5 whitespace-nowrap">
                          <span
                            className={`rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold ${
                              rule.activeOwner === 'MANUAL'
                                ? 'border-rose-500/30 bg-rose-500/10 text-rose-600 dark:text-rose-400'
                                : rule.isFallback
                                  ? 'border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-400'
                                  : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                            }`}
                          >
                            {rule.activeOwner}
                          </span>
                        </td>
                        <td className="px-3 py-2.5 whitespace-nowrap">
                          {rule.activeOwner === 'MANUAL' ? (
                            <span className="text-[11px] font-medium text-rose-500">人工维护</span>
                          ) : rule.isFallback ? (
                            <span className="text-[11px] font-medium text-amber-500">兜底托管</span>
                          ) : (
                            <span className="text-[11px] font-medium text-emerald-500">
                              主源直管
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 pl-3 text-[11px] text-[var(--of-text-muted)]">
                          {rule.boundaryNote}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {governance && (
            <section className="of-surface rounded-xl p-5">
              <h2 className="mb-3 flex items-center gap-1.5 text-sm font-semibold text-[var(--of-text)]">
                <ShieldCheck className="h-4 w-4 text-emerald-500" />
                防重复过账与幂等治理铁律（Diagram 56）
              </h2>
              <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
                {governance.antiDoublePostingRules.map((rule, idx) => (
                  <div
                    key={idx}
                    className="rounded-lg border border-[var(--of-border)] bg-[var(--of-surface-elevated)] p-3 text-[11px] leading-relaxed text-[var(--of-text-muted)]"
                  >
                    {rule}
                  </div>
                ))}
              </div>
            </section>
          )}
        </div>

        {/* Sticky Commercial Pre-Sales Estimator */}
        <aside className="xl:col-span-3">
          <div className="of-surface sticky top-4 space-y-4 rounded-xl p-5">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-[var(--of-text)]">售前测算工具</h2>
                <p className="text-[10px] text-[var(--of-text-dim)]">仅供参考，非合同正式报价</p>
              </div>
              {quote && (
                <span className="rounded border border-cyan-500/30 bg-cyan-500/10 px-2 py-0.5 font-mono text-[10px] font-bold text-sky-700 dark:text-cyan-300">
                  {quote.tier}
                </span>
              )}
            </div>

            {quote ? (
              <>
                <div className="rounded-xl border border-[var(--of-border)] bg-[var(--of-surface-elevated)] p-3.5">
                  <div className="text-[11px] text-[var(--of-text-dim)]">折后年度参考测算价</div>
                  <div className="mt-1 tabular-nums font-mono text-2xl font-bold text-[var(--of-text)]">
                    {formatCny(quote.finalAnnualCny)}
                  </div>
                  <div className="mt-0.5 tabular-nums font-mono text-xs text-[var(--of-text-dim)]">
                    USD ${quote.finalAnnualUsd.toLocaleString('en-US')} / 年
                  </div>
                  {quote.bundleDiscountPct > 0 && (
                    <div className="mt-2 flex items-center justify-between border-t border-[var(--of-border)] pt-2 text-[11px]">
                      <span className="text-[var(--of-text-dim)] line-through">
                        目录价 {formatCny(quote.annualLicenseCny)}
                      </span>
                      <span className="font-mono font-semibold text-emerald-600 dark:text-emerald-400">
                        阶梯 -{quote.bundleDiscountPct}%
                      </span>
                    </div>
                  )}
                </div>

                <div className="space-y-2 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="text-[var(--of-text-muted)]">已选模块数</span>
                    <span className="tabular-nums font-mono font-semibold">
                      {quote.systemCount} / 16 套
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-[var(--of-text-muted)]">参考实施周期</span>
                    <span className="tabular-nums font-mono font-semibold">
                      {quote.estimatedDays} 天
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-[var(--of-text-muted)]">AI Mesh 协同中枢</span>
                    <span className="flex items-center gap-1 font-medium">
                      {quote.aiMeshIncluded ? (
                        <>
                          <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" />
                          随包包含
                        </>
                      ) : (
                        <span className="text-amber-500">4 套以上包含</span>
                      )}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-[var(--of-text-muted)]">治理成熟度评分</span>
                    <span className="tabular-nums font-mono font-semibold">
                      {governance?.maturityScore ?? 0} / 100
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-[var(--of-text-muted)]">严重依赖冲突</span>
                    <span
                      className={`tabular-nums font-mono font-semibold ${
                        criticalCount > 0 ? 'text-rose-500' : 'text-emerald-500'
                      }`}
                    >
                      {criticalCount} 项
                    </span>
                  </div>
                </div>

                <div className="rounded-lg border border-[var(--of-border)] bg-[var(--of-bg-subtle)] p-3 text-[11px] text-[var(--of-text-muted)]">
                  <div className="mb-1.5 font-medium text-[var(--of-text)]">参考阶梯规则</div>
                  <div className="space-y-1 font-mono text-[10px]">
                    <div className={quote.tier === 'Starter' ? 'font-semibold text-cyan-500' : ''}>
                      Starter (1–3套) · 0%
                    </div>
                    <div className={quote.tier === 'Growth' ? 'font-semibold text-cyan-500' : ''}>
                      Growth (4–6套) · -10% + AI Mesh
                    </div>
                    <div
                      className={quote.tier === 'Enterprise' ? 'font-semibold text-cyan-500' : ''}
                    >
                      Enterprise (7–11套) · -18% + AI Mesh
                    </div>
                    <div className={quote.tier === 'Flagship' ? 'font-semibold text-cyan-500' : ''}>
                      Flagship (12–16套) · -25% + AI Mesh
                    </div>
                  </div>
                </div>

                <Link
                  to="/blueprint"
                  className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-cyan-600 py-2.5 text-xs font-medium text-white transition-colors hover:bg-cyan-500"
                >
                  <FileText className="h-3.5 w-3.5" />
                  生成售前蓝图与测算书
                </Link>
              </>
            ) : (
              <div className="py-6 text-center text-xs text-[var(--of-text-dim)]">
                加载测算信息中…
              </div>
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}
