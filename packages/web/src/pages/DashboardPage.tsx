import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  Activity,
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  ArrowUpRight,
  Bot,
  CheckCircle2,
  Cpu,
  FileText,
  Flame,
  GitBranch,
  Layers,
  Minus,
  Package,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import {
  SYSTEM_GROUPS,
  SYSTEM_MAP,
  type IntegrationEvent,
  type KpiMetric,
  type SystemGroup,
} from '@omnifactory/shared';
import { api, ApiError } from '../api/client';
import { usePlatform } from '../context/PlatformContext';
import { KpiDrilldownModal } from '../components/KpiDrilldownModal';

const GROUP_ORDER: SystemGroup[] = ['planning', 'commercial', 'shopfloor', 'logistics', 'quality'];

const DEMO_LAUNCHERS = [
  {
    id: 'delivery-100',
    title: '100台设备月底交付分析',
    subtitle: '订单齐套、在制工单与欠料闭环（演示）',
    badge: '跨系统',
    icon: Package,
    accent: 'text-sky-600 dark:text-cyan-400 border-cyan-500/30 bg-cyan-500/10',
    prompt:
      '客户订单要 100 台设备月底交付，请综合当前启用的系统分析现货、在制、供应链瓶颈与建议动作。',
  },
  {
    id: 'ecn-b',
    title: 'ECN B版变更影响分析',
    subtitle: 'A/B版隔离、在制工单与生效断点',
    badge: 'PLM·MES·WMS',
    icon: RefreshCw,
    accent: 'text-violet-600 dark:text-violet-400 border-violet-500/30 bg-violet-500/10',
    prompt: '分析工程变更从 A 版升级到 B 版的变更影响范围，区分已完工库存、待检批次和在制工单。',
  },
  {
    id: 'lineage-trace',
    title: 'RM-CTRL-202604A 批次追溯',
    subtitle: '正反向谱系穿透 · 序列号与订单定位',
    badge: 'Diagram 50',
    icon: GitBranch,
    accent: 'text-emerald-600 dark:text-emerald-400 border-emerald-500/30 bg-emerald-500/10',
    prompt:
      '对原材料批次 RM-CTRL-202604A 执行正反向质量追溯，列出受影响的工单、序列号、发运单和处置建议。',
  },
  {
    id: 'cnc-overheat',
    title: 'CNC-04过热与排程瓶颈',
    subtitle: 'SCADA温升告警 · APS重排与EAM维保',
    badge: 'IT/OT 联动',
    icon: Flame,
    accent: 'text-amber-600 dark:text-amber-400 border-amber-500/30 bg-amber-500/10',
    prompt: '检查 CNC-04 主轴温升告警和 APS 有限产能瓶颈负载，给出维护与重排方案。',
  },
  {
    id: 'lost-ack',
    title: '丢失回执幂等对账',
    subtitle: 'DELIVERED_ACK_LOST · 防重复扣账核销',
    badge: 'Diagram 56',
    icon: ShieldAlert,
    accent: 'text-rose-600 dark:text-rose-400 border-rose-500/30 bg-rose-500/10',
    prompt:
      '检查当前存在 DELIVERED_ACK_LOST 或 FAILED 状态的跨系统事件，说明防重复扣账恢复策略并生成对账动作。',
  },
];

const PROD_LAUNCHERS = [
  {
    id: 'delivery-risk',
    title: '实时交付与缺料分析',
    subtitle: '检索当前在手订单、现货库存与延期采购单',
    badge: '实时数据',
    icon: Package,
    accent: 'text-sky-600 dark:text-cyan-400 border-cyan-500/30 bg-cyan-500/10',
    prompt: '基于当前真实业务记录，分析存在交期风险的订单、可用库存、待检批次与供应链延期项。',
  },
  {
    id: 'ecn-impact',
    title: '工程变更影响评估',
    subtitle: '梳理已发布 ECN 与相关工单/物料清单范围',
    badge: 'PLM·MES',
    icon: RefreshCw,
    accent: 'text-violet-600 dark:text-violet-400 border-violet-500/30 bg-violet-500/10',
    prompt: '分析当前系统中的工程变更（ECN）与对应 BOM 版本，评估受影响的工单与库存。',
  },
  {
    id: 'batch-trace',
    title: '批次与质量追溯查询',
    subtitle: '基于谱系边表执行正反向批次定位',
    badge: '追溯引擎',
    icon: GitBranch,
    accent: 'text-emerald-600 dark:text-emerald-400 border-emerald-500/30 bg-emerald-500/10',
    prompt: '检索当前存在的冻结/待检批次并分析其上下游关联工单与发运影响范围。',
  },
  {
    id: 'capacity-alert',
    title: '设备告警与排程瓶颈',
    subtitle: '汇总异常点位、维修工单与高负载资源',
    badge: 'APS·EAM',
    icon: Flame,
    accent: 'text-amber-600 dark:text-amber-400 border-amber-500/30 bg-amber-500/10',
    prompt: '检查当前处于告警状态的设备点位、维保工单与 APS 资源负载瓶颈，给出缓解建议。',
  },
  {
    id: 'event-recon',
    title: '跨系统事件对账核查',
    subtitle: '排查死信、超时与待对账异步投递事件',
    badge: 'Outbox',
    icon: ShieldAlert,
    accent: 'text-rose-600 dark:text-rose-400 border-rose-500/30 bg-rose-500/10',
    prompt: '核查当前处于待对账、重试或失败状态的跨系统集成事件，并给出恢复提案。',
  },
];

const EVENT_STATUS_META: Record<IntegrationEvent['status'], { label: string; cls: string }> = {
  PROCESSED: {
    label: 'PROCESSED',
    cls: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400',
  },
  RECONCILED: {
    label: 'RECONCILED',
    cls: 'border-sky-500/30 bg-sky-500/10 text-sky-600 dark:text-cyan-400',
  },
  DELIVERED_ACK_LOST: {
    label: 'ACK_LOST 告警',
    cls: 'border-rose-500/40 bg-rose-500/15 text-rose-600 dark:text-rose-300',
  },
  DUPLICATE_BLOCKED: {
    label: 'DUPLICATE_BLOCKED',
    cls: 'border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-400',
  },
  FAILED: {
    label: 'FAILED',
    cls: 'border-rose-500/40 bg-rose-500/15 text-rose-600 dark:text-rose-400',
  },
};

const DATA_STATUS_LABELS: Record<
  NonNullable<KpiMetric['dataStatus']>,
  { label: string; cls: string }
> = {
  live: {
    label: '实时',
    cls: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400',
  },
  unupdated: {
    label: '待更新',
    cls: 'border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-400',
  },
  zero_actual: {
    label: '实际零值',
    cls: 'border-[var(--of-border-strong)] bg-[var(--of-bg-subtle)] text-[var(--of-text-dim)]',
  },
};

function formatCny(v: number) {
  return `¥${v.toLocaleString('zh-CN')}`;
}

export function DashboardPage() {
  const {
    appMode,
    config,
    governance,
    presets,
    systems,
    activeSystems,
    openAiWithPrompt,
    dataVersion,
  } = usePlatform();
  const navigate = useNavigate();

  const [kpis, setKpis] = useState<KpiMetric[]>([]);
  const [events, setEvents] = useState<IntegrationEvent[]>([]);
  const [loadingData, setLoadingData] = useState(true);
  const [loadError, setLoadError] = useState<{ message: string; requestId?: string } | null>(null);
  const [selectedMetricId, setSelectedMetricId] = useState<string | null>(null);

  const launchers = useMemo(
    () => (appMode === 'demo' ? DEMO_LAUNCHERS : PROD_LAUNCHERS),
    [appMode],
  );

  useEffect(() => {
    let active = true;
    const load = async () => {
      setLoadingData(true);
      setLoadError(null);
      try {
        const [kpiList, eventRes] = await Promise.all([
          api.getKpis(),
          api.getIntegrationEvents({ limit: 8, offset: 0 }),
        ]);
        if (!active) return;
        setKpis(kpiList);
        setEvents(eventRes.events);
      } catch (err) {
        if (!active) return;
        if (err instanceof ApiError) {
          setLoadError({ message: err.message, requestId: err.requestId });
        } else {
          setLoadError({ message: err instanceof Error ? err.message : '加载运营指标失败' });
        }
      } finally {
        if (active) setLoadingData(false);
      }
    };
    void load();
    return () => {
      active = false;
    };
  }, [dataVersion, activeSystems.length]);

  const activePreset = useMemo(
    () => presets.find((p) => p.id === config?.activePresetId) ?? null,
    [config?.activePresetId, presets],
  );

  const groupedActive = useMemo(() => {
    const set = new Set(activeSystems);
    return GROUP_ORDER.map((group) => ({
      meta: SYSTEM_GROUPS[group],
      items: systems.filter((s) => s.group === group && set.has(s.code)),
    })).filter((g) => g.items.length > 0);
  }, [systems, activeSystems]);

  const ackLostCount = events.filter(
    (e) => e.status === 'DELIVERED_ACK_LOST' || e.status === 'FAILED',
  ).length;
  const fallbackCount = governance?.sotRules.filter((r) => r.isFallback).length ?? 0;
  const quote = governance?.quote;

  return (
    <div className="space-y-6">
      {/* Executive Control Tower Header */}
      <section className="of-surface rounded-xl p-5">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-cyan-500/30 bg-cyan-500/10 px-2.5 py-0.5 text-[11px] font-medium text-sky-700 dark:text-cyan-300">
                <Cpu className="h-3 w-3" />
                实时数字工厂控制塔
              </span>
              <span className="rounded-full border border-[var(--of-border-strong)] bg-[var(--of-surface-elevated)] px-2.5 py-0.5 text-[11px] text-[var(--of-text-muted)]">
                {activePreset ? `当前预设：${activePreset.name}` : '当前为自定义组合'}
              </span>
              {ackLostCount > 0 && (
                <Link
                  to="/integration"
                  className="inline-flex items-center gap-1 rounded-full border border-rose-500/40 bg-rose-500/15 px-2.5 py-0.5 text-[11px] font-medium text-rose-600 dark:text-rose-300"
                >
                  <AlertCircle className="h-3 w-3" />
                  {ackLostCount} 条事件待对账
                </Link>
              )}
            </div>
            <h1 className="text-xl font-semibold tracking-tight text-[var(--of-text)] md:text-2xl">
              {config?.companyName || 'OmniFactory 工作空间'}
            </h1>
            <p className="text-xs text-[var(--of-text-muted)] md:text-sm">
              已激活{' '}
              <span className="font-mono font-semibold text-[var(--of-text)]">
                {activeSystems.length}/16
              </span>{' '}
              套工业域台账，架构治理成熟度{' '}
              <span className="font-mono font-semibold text-[var(--of-text)]">
                {governance?.maturityScore ?? 0}/100
              </span>
              {fallbackCount > 0
                ? `（其中 ${fallbackCount} 个主源域启用兜底托管）`
                : '（10 大主源域零兜底冲突）'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Link
              to="/composer"
              className="flex items-center gap-1.5 rounded-lg border border-[var(--of-border-strong)] bg-[var(--of-surface-elevated)] px-3.5 py-2 text-xs font-medium text-[var(--of-text)] transition-colors hover:border-[var(--of-accent-border)]"
            >
              <Layers className="h-3.5 w-3.5 text-sky-600 dark:text-cyan-400" />
              编排系统组合
            </Link>
            <Link
              to="/ai"
              className="flex items-center gap-1.5 rounded-lg bg-cyan-600 px-3.5 py-2 text-xs font-medium text-white transition-colors hover:bg-cyan-500"
            >
              <Sparkles className="h-3.5 w-3.5" />
              打开 AI 指挥中心
            </Link>
            <Link
              to="/blueprint"
              className="flex items-center gap-1.5 rounded-lg border border-[var(--of-border-strong)] bg-[var(--of-surface-elevated)] px-3.5 py-2 text-xs font-medium text-[var(--of-text)] transition-colors hover:border-[var(--of-accent-border)]"
            >
              <FileText className="h-3.5 w-3.5 text-[var(--of-text-muted)]" />
              售前蓝图
            </Link>
          </div>
        </div>
      </section>

      {/* Error State Banner */}
      {loadError && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-xs text-rose-600 dark:text-rose-300"
        >
          <div className="flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>控制塔指标加载失败：{loadError.message}</span>
          </div>
          {loadError.requestId && (
            <span className="font-mono text-[10px] opacity-80">
              Request ID: {loadError.requestId}
            </span>
          )}
        </div>
      )}

      {/* 6 Live DB-Derived KPI Cards */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-sm font-semibold text-[var(--of-text)]">
              核心运营指标（点击任意指标下钻审计口径）
            </h2>
            <p className="text-[11px] text-[var(--of-text-dim)]">
              全部指标由实时 SQLite 业务单据计算得出，区分未更新数据与实际零值（Diagram 58）
            </p>
          </div>
          <span className="font-mono text-[11px] text-[var(--of-text-dim)]">
            {loadingData ? '同步中…' : `${kpis.length} 项指标`}
          </span>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
          {loadingData && kpis.length === 0
            ? Array.from({ length: 6 }).map((_, idx) => (
                <div
                  key={idx}
                  className="of-surface h-36 animate-pulse rounded-xl bg-[var(--of-surface-elevated)]"
                />
              ))
            : kpis.map((kpi) => {
                const statusColor =
                  kpi.status === 'healthy'
                    ? 'bg-emerald-500'
                    : kpi.status === 'warning'
                      ? 'bg-amber-500'
                      : 'bg-rose-500';
                const statusText =
                  kpi.status === 'healthy'
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : kpi.status === 'warning'
                      ? 'text-amber-600 dark:text-amber-400'
                      : 'text-rose-600 dark:text-rose-400';
                const TrendIcon =
                  kpi.trend === 'up' ? TrendingUp : kpi.trend === 'down' ? TrendingDown : Minus;
                const dataBadge = kpi.dataStatus ? DATA_STATUS_LABELS[kpi.dataStatus] : null;
                const isUnupdated = kpi.dataStatus === 'unupdated' || kpi.rawValue === null;

                return (
                  <button
                    key={kpi.id}
                    type="button"
                    onClick={() => setSelectedMetricId(kpi.id)}
                    className="of-surface group flex flex-col justify-between rounded-xl p-4 text-left transition-all hover:border-[var(--of-accent-border)] hover:shadow-md"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className="text-xs font-medium text-[var(--of-text-muted)]">
                        {kpi.name}
                      </span>
                      <span className={`mt-1 h-2 w-2 shrink-0 rounded-full ${statusColor}`} />
                    </div>

                    <div className="my-2.5 flex items-baseline gap-1.5">
                      <span className="tabular-nums font-mono text-2xl font-bold tracking-tight text-[var(--of-text)]">
                        {isUnupdated ? '待更新' : Number.isFinite(kpi.value) ? kpi.value : '—'}
                      </span>
                      {!isUnupdated && (
                        <span className="text-xs text-[var(--of-text-dim)]">{kpi.unit}</span>
                      )}
                    </div>

                    <div className="space-y-2">
                      <div className="flex items-center justify-between gap-1 text-[10px]">
                        {dataBadge && (
                          <span
                            className={`rounded border px-1 py-0.5 font-medium ${dataBadge.cls}`}
                          >
                            {dataBadge.label}
                          </span>
                        )}
                        {kpi.formulaVersion && (
                          <span className="font-mono text-[var(--of-text-dim)]">
                            口径 {kpi.formulaVersion}
                          </span>
                        )}
                      </div>
                      <div className="flex items-center justify-between text-[11px]">
                        <span className={`flex items-center gap-1 font-medium ${statusText}`}>
                          <TrendIcon className="h-3 w-3" />
                          {kpi.delta}
                        </span>
                        <span className="tabular-nums font-mono text-[var(--of-text-dim)]">
                          目标 {kpi.target}
                          {kpi.unit}
                        </span>
                      </div>
                      <div className="flex items-center justify-between border-t border-[var(--of-border)] pt-2">
                        <div className="flex flex-wrap gap-1">
                          {kpi.requiredSystems.slice(0, 3).map((code) => (
                            <span
                              key={code}
                              className="rounded bg-[var(--of-bg-subtle)] px-1 py-0.5 font-mono text-[9px] text-[var(--of-text-dim)]"
                            >
                              {code}
                            </span>
                          ))}
                        </div>
                        <span className="flex items-center gap-0.5 text-[10px] text-sky-600 opacity-75 transition-opacity group-hover:opacity-100 dark:text-cyan-400">
                          下钻
                          <ArrowUpRight className="h-3 w-3" />
                        </span>
                      </div>
                    </div>
                  </button>
                );
              })}
          {!loadingData && !loadError && kpis.length === 0 && (
            <div className="of-surface col-span-full rounded-xl p-6 text-center text-xs text-[var(--of-text-dim)]">
              暂无可计算的 KPI 数据，请先在编排器中启用相关业务系统并录入单据。
            </div>
          )}
        </div>
      </section>

      {/* AI Scenario Launchers */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="flex items-center gap-1.5 text-sm font-semibold text-[var(--of-text)]">
              <Bot className="h-4 w-4 text-cyan-500" />
              {appMode === 'demo'
                ? '旗舰 AI 跨系统协同场景（演示一键诊断）'
                : 'AI 跨系统实时诊断快捷入口'}
            </h2>
            <p className="text-[11px] text-[var(--of-text-dim)]">
              自动呼出全局 AI 助手，按当前启用的系统作用域执行实时数据推理并签发可审批提案
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-5">
          {launchers.map((sc) => {
            const Icon = sc.icon;
            return (
              <button
                key={sc.id}
                type="button"
                onClick={() => openAiWithPrompt(sc.prompt)}
                className="of-surface group flex flex-col justify-between rounded-xl p-4 text-left transition-all hover:border-[var(--of-accent-border)] hover:bg-[var(--of-surface-elevated)]"
              >
                <div>
                  <div className="mb-3 flex items-center justify-between">
                    <div
                      className={`flex h-8 w-8 items-center justify-center rounded-lg border ${sc.accent}`}
                    >
                      <Icon className="h-4 w-4" />
                    </div>
                    <span className="rounded border border-[var(--of-border)] bg-[var(--of-bg-subtle)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--of-text-dim)]">
                      {sc.badge}
                    </span>
                  </div>
                  <h3 className="text-[13px] font-semibold text-[var(--of-text)] group-hover:text-sky-700 dark:group-hover:text-cyan-300">
                    {sc.title}
                  </h3>
                  <p className="mt-1 text-[11px] leading-relaxed text-[var(--of-text-dim)]">
                    {sc.subtitle}
                  </p>
                </div>
                <div className="mt-3 flex items-center gap-1 text-[11px] font-medium text-sky-600 dark:text-cyan-400">
                  立即诊断
                  <ArrowRight className="h-3 w-3 transition-transform group-hover:translate-x-0.5" />
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* Main Split: Active Systems Grid + Live Event Feed & Commercial Snapshot */}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
        <section className="space-y-3 xl:col-span-2">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-[var(--of-text)]">
              已启用系统工作台（{activeSystems.length}/16）
            </h2>
            <Link
              to="/composer"
              className="text-xs font-medium text-sky-600 hover:underline dark:text-cyan-400"
            >
              管理组合 →
            </Link>
          </div>

          {groupedActive.length === 0 ? (
            <div className="of-surface rounded-xl p-8 text-center">
              <p className="text-sm text-[var(--of-text-muted)]">当前尚未启用任何业务系统</p>
              <Link
                to="/composer"
                className="mt-3 inline-flex items-center gap-1.5 rounded-lg bg-cyan-600 px-4 py-2 text-xs font-medium text-white hover:bg-cyan-500"
              >
                前往系统编排器
              </Link>
            </div>
          ) : (
            <div className="space-y-4">
              {groupedActive.map(({ meta, items }) => (
                <div key={meta.id} className="space-y-2">
                  <div className="flex items-center gap-2 text-xs font-medium text-[var(--of-text-dim)]">
                    <span
                      className="h-2 w-2 rounded-full"
                      style={{ backgroundColor: meta.color }}
                    />
                    <span>{meta.name}</span>
                    <span className="font-mono text-[10px] opacity-75">{meta.englishName}</span>
                  </div>
                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                    {items.map((sys) => (
                      <button
                        key={sys.code}
                        type="button"
                        onClick={() => navigate(`/systems/${sys.code}`)}
                        className="of-surface group flex flex-col justify-between rounded-xl p-3.5 text-left transition-all hover:border-[var(--of-accent-border)]"
                      >
                        <div>
                          <div className="flex items-center justify-between gap-2">
                            <span
                              className="rounded px-2 py-0.5 font-mono text-[11px] font-bold"
                              style={{
                                backgroundColor: `${sys.color}20`,
                                color: sys.color,
                              }}
                            >
                              {sys.code}
                            </span>
                            <span className="tabular-nums font-mono text-[11px] text-[var(--of-text-dim)]">
                              {sys.recordCount} 条记录
                            </span>
                          </div>
                          <div className="mt-2 text-xs font-semibold text-[var(--of-text)] group-hover:text-sky-700 dark:group-hover:text-cyan-300">
                            {sys.name}
                          </div>
                          <p className="mt-1 line-clamp-2 text-[11px] text-[var(--of-text-dim)]">
                            {sys.tagline}
                          </p>
                        </div>
                        <div className="mt-2.5 flex items-center justify-between border-t border-[var(--of-border)] pt-2 text-[10px] text-[var(--of-text-dim)]">
                          <span className="truncate font-mono">
                            {sys.primaryKeys.slice(0, 2).join(' · ')}
                          </span>
                          <ArrowUpRight className="h-3.5 w-3.5 shrink-0 text-[var(--of-text-dim)] group-hover:text-cyan-500" />
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Right Column: Commercial Snapshot + Live Event Feed */}
        <div className="space-y-6">
          {quote && (
            <section className="of-surface rounded-xl p-4">
              <div className="mb-3 flex items-center justify-between">
                <span className="text-xs font-semibold text-[var(--of-text)]">
                  售前测算工具 · 参考估算
                </span>
                <span className="rounded border border-cyan-500/30 bg-cyan-500/10 px-2 py-0.5 font-mono text-[10px] font-semibold text-sky-700 dark:text-cyan-300">
                  {quote.tier}
                </span>
              </div>
              <div className="space-y-2.5">
                <div>
                  <div className="text-[11px] text-[var(--of-text-dim)]">
                    估算年度参考价（非合同约束报价）
                  </div>
                  <div className="mt-0.5 flex items-baseline gap-2">
                    <span className="tabular-nums font-mono text-2xl font-bold text-[var(--of-text)]">
                      {formatCny(quote.finalAnnualCny)}
                    </span>
                    {quote.bundleDiscountPct > 0 && (
                      <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-emerald-600 dark:text-emerald-400">
                        -{quote.bundleDiscountPct}%
                      </span>
                    )}
                  </div>
                  <div className="tabular-nums font-mono text-[11px] text-[var(--of-text-dim)]">
                    ≈ ${quote.finalAnnualUsd.toLocaleString('en-US')} / 年
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-2 border-t border-[var(--of-border)] pt-2.5 text-xs">
                  <div className="rounded-lg bg-[var(--of-surface-elevated)] p-2">
                    <div className="text-[10px] text-[var(--of-text-dim)]">参考实施周期</div>
                    <div className="tabular-nums font-mono font-semibold text-[var(--of-text)]">
                      {quote.estimatedDays} 天
                    </div>
                  </div>
                  <div className="rounded-lg bg-[var(--of-surface-elevated)] p-2">
                    <div className="text-[10px] text-[var(--of-text-dim)]">AI Mesh 中枢</div>
                    <div className="flex items-center gap-1 font-semibold text-[var(--of-text)]">
                      {quote.aiMeshIncluded ? (
                        <>
                          <CheckCircle2 className="h-3 w-3 text-emerald-500" />
                          包含
                        </>
                      ) : (
                        <>
                          <AlertTriangle className="h-3 w-3 text-amber-500" />
                          选配
                        </>
                      )}
                    </div>
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-2 pt-1">
                  <Link
                    to="/composer"
                    className="flex items-center justify-center rounded-lg border border-[var(--of-border-strong)] py-1.5 text-xs font-medium text-[var(--of-text)] hover:border-[var(--of-accent-border)]"
                  >
                    调整组合
                  </Link>
                  <Link
                    to="/blueprint"
                    className="flex items-center justify-center rounded-lg bg-cyan-600 py-1.5 text-xs font-medium text-white hover:bg-cyan-500"
                  >
                    导出测算书
                  </Link>
                </div>
              </div>
            </section>
          )}

          <section className="of-surface rounded-xl p-4">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="flex items-center gap-1.5 text-xs font-semibold text-[var(--of-text)]">
                <Activity className="h-3.5 w-3.5 text-cyan-500" />
                实时跨系统事件总线
              </h2>
              <Link
                to="/integration"
                className="text-[11px] font-medium text-sky-600 hover:underline dark:text-cyan-400"
              >
                演练与 Outbox →
              </Link>
            </div>
            <div className="space-y-2">
              {events.map((ev) => {
                const meta = EVENT_STATUS_META[ev.status] ?? EVENT_STATUS_META.PROCESSED;
                const srcColor = SYSTEM_MAP[ev.sourceSystem]?.color ?? '#64748b';
                const tgtColor = SYSTEM_MAP[ev.targetSystem]?.color ?? '#64748b';
                return (
                  <div
                    key={ev.id}
                    className="rounded-lg border border-[var(--of-border)] bg-[var(--of-surface-elevated)] p-2.5 text-[11px]"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate font-mono text-[10px] font-medium text-[var(--of-text)]">
                        {ev.eventId}
                      </span>
                      <span
                        className={`shrink-0 rounded border px-1.5 py-0.5 font-mono text-[9px] font-semibold ${meta.cls}`}
                      >
                        {meta.label}
                      </span>
                    </div>
                    <div className="mt-1 flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1 font-mono text-[10px]">
                        <span style={{ color: srcColor }} className="font-semibold">
                          {ev.sourceSystem}
                        </span>
                        <span className="text-[var(--of-text-dim)]">→</span>
                        <span style={{ color: tgtColor }} className="font-semibold">
                          {ev.targetSystem}
                        </span>
                        <span className="ml-1 truncate text-[var(--of-text-dim)]">
                          {ev.eventType}
                        </span>
                      </div>
                      {ev.voucherNo && (
                        <span className="shrink-0 font-mono text-[9px] text-[var(--of-text-dim)]">
                          {ev.voucherNo}
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
              {!loadingData && events.length === 0 && (
                <div className="py-6 text-center text-xs text-[var(--of-text-dim)]">
                  暂无集成事件记录
                </div>
              )}
            </div>
          </section>
        </div>
      </div>

      <KpiDrilldownModal metricId={selectedMetricId} onClose={() => setSelectedMetricId(null)} />
    </div>
  );
}
