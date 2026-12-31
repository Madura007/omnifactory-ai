import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  CheckCircle2,
  Download,
  FileJson,
  FileText,
  Layers,
  Loader2,
  Milestone,
  ShieldCheck,
  Users,
} from 'lucide-react';
import { SYSTEM_GROUPS } from '@omnifactory/shared';
import { api } from '../api/client';
import { usePlatform } from '../context/PlatformContext';

const PRICING_TIERS = [
  {
    tier: 'Starter',
    range: '1–3 套系统',
    discount: '0%',
    aiMesh: '可选加购',
    target: '单车间/仓储试点验证',
    days: '30–90 天',
  },
  {
    tier: 'Growth',
    range: '4–6 套系统',
    discount: '10%',
    aiMesh: '包含',
    target: '核心执行+仓储+质量闭环',
    days: '60–120 天',
  },
  {
    tier: 'Enterprise',
    range: '7–11 套系统',
    discount: '18%',
    aiMesh: '包含',
    target: '单厂全链路集成升级',
    days: '120–210 天',
  },
  {
    tier: 'Flagship',
    range: '12–16 套系统',
    discount: '25%',
    aiMesh: '包含（旗舰多智能体）',
    target: '多厂协同与灯塔工厂底座',
    days: '210–280 天',
  },
];

const SCOPE_MATRIX = [
  {
    category: '既有系统',
    owner: '客户 IT / 现有供应商',
    scope: '保留已投产财务/ERP/HR 核心系统，提供标准 REST/JDBC 接口与数据字典',
    phase: '复用接入',
  },
  {
    category: '设备与第三方',
    owner: '自动化集成商 / 设备厂',
    scope: 'PLC/CNC/传感器 OPC-UA、Modbus、条码枪与物流堆垛机协议采集点位开放',
    phase: '接口联调',
  },
  {
    category: '业务数据提供方',
    owner: '客户制造/计划/质量部门',
    scope: '物料主数据清洗、BOM 版本核对、工艺路线及期初库位批次盘点确认',
    phase: '上线前必达',
  },
  {
    category: '本期实施范围',
    owner: 'OmniFactory 交付团队',
    scope: '所选模块配置、SOT 边界治理、幂等事件总线部署、AI 作用域编排与关键用户培训',
    phase: '本期交付',
  },
  {
    category: '后续建设',
    owner: '联合数智化委员会',
    scope: '预测性维护模型精调、跨基地 APS 优化算法升级、供应链金融与客户门户延伸',
    phase: '二期演进',
  },
];

const DELIVERABLES = [
  '1. 《系统主源边界与接口契约基线书》（含 10 大 SOT 域与幂等 eventId 规范）',
  '2. 《主数据编码与批次谱系清洗确认单》（客户业务方签字冻结）',
  '3. 《端到端 UAT 联调与回执丢失恢复测试报告》（含 Diagram 56 演练）',
  '4. 《关键岗位 SOP 与上线切账应急回滚预案》（支持 72 小时双轨校验）',
];

const ROLLOUT_STAGES = [
  {
    stage: 'Stage 1',
    title: '蓝图冻结与主数据治理',
    duration: '第 1–4 周',
    desc: '确认生产模式预设、SOT 归属、清洗物料/BOM/库位主数据，完成 IT/OT 网络分区规划。',
  },
  {
    stage: 'Stage 2',
    title: '核心主干与幂等总线部署',
    duration: '第 5–10 周',
    desc: '上线选定的核心执行系统与 eventId 幂等事件总线，打通工单、批次、报工与库存变动链。',
  },
  {
    stage: 'Stage 3',
    title: '端到端联调与 AI 协同验证',
    duration: '第 11–14 周',
    desc: '完成回执丢失对账演练、批次正反向追溯测试、KPI 口径校验及跨系统 AI 动作审批演练。',
  },
  {
    stage: 'Stage 4',
    title: '试运行切账与灯塔验收',
    duration: '第 15–16+ 周',
    desc: '双轨运行核平账实差异，关闭试点手工台账，移交运维手册并输出 ROI 阶段复盘。',
  },
];

const ACCEPTANCE_GATES = [
  { gate: 'Gate 1', title: '蓝图与边界签收', criteria: 'SOT 主源矩阵与接口清单获双方负责人签署，零未决多头写入冲突。' },
  { gate: 'Gate 2', title: '主数据准确率达标', criteria: '物料/BOM/客户/设备编码查重通过率 ≥ 99.5%，分发回执 100% 对齐。' },
  { gate: 'Gate 3', title: '接口幂等与恢复验证', criteria: '模拟 DELIVERED_ACK_LOST 重复推送 100% 拦截，账务仅过账一次。' },
  { gate: 'Gate 4', title: '正反向谱系穿透', criteria: '任选原料批次可在 5 秒内定位关联工单、序列号、检验结论与发运单。' },
  { gate: 'Gate 5', title: '账实与 KPI 一致性', criteria: '试点期实物库位与财务账差异率 < 0.2%，6 大核心 KPI 可点击下钻至原始单据。' },
  { gate: 'Gate 6', title: '运维移交与正式上线', criteria: '连续 14 天稳定运行无 P1 故障，关键用户通过操作考核并完成应急回滚演练。' },
];

function formatCny(v: number) {
  return `¥${v.toLocaleString('zh-CN')}`;
}

function triggerDownload(content: string, filename: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export function BlueprintPage() {
  const { config, governance, presets, systems, activeSystems } = usePlatform();
  const [exporting, setExporting] = useState<'md' | 'json' | null>(null);
  const [exportNote, setExportNote] = useState<string | null>(null);

  const activePreset = useMemo(
    () => presets.find((p) => p.id === config?.activePresetId) ?? null,
    [config?.activePresetId, presets],
  );

  const selectedDefs = useMemo(() => {
    const set = new Set(activeSystems);
    return systems.filter((s) => set.has(s.code));
  }, [systems, activeSystems]);

  const quote = governance?.quote;

  const handleExport = async (format: 'md' | 'json') => {
    setExporting(format);
    setExportNote(null);
    try {
      const result = await api.exportBlueprint(format);
      const stamp = new Date().toISOString().slice(0, 10);
      if (format === 'md') {
        const text =
          typeof result === 'string' ? result : JSON.stringify(result, null, 2);
        triggerDownload(text, `OmniFactory-Blueprint-${stamp}.md`, 'text/markdown;charset=utf-8');
        setExportNote('已导出 Markdown 商业方案书');
      } else {
        const text =
          typeof result === 'string' ? result : JSON.stringify(result, null, 2);
        triggerDownload(text, `OmniFactory-Config-${stamp}.json`, 'application/json;charset=utf-8');
        setExportNote('已导出 JSON 系统配置清单');
      }
      setTimeout(() => setExportNote(null), 3500);
    } catch (err) {
      setExportNote(`导出失败：${err instanceof Error ? err.message : '未知错误'}`);
    } finally {
      setExporting(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Proposal Hero */}
      <section className="of-surface rounded-xl p-6">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <div className="mb-2 flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1 rounded-full border border-cyan-500/30 bg-cyan-500/10 px-2.5 py-0.5 text-[11px] font-medium text-sky-700 dark:text-cyan-300">
                <FileText className="h-3 w-3" />
                商业蓝图与交付建议书
              </span>
              <span className="rounded-full border border-[var(--of-border-strong)] bg-[var(--of-surface-elevated)] px-2.5 py-0.5 text-[11px] text-[var(--of-text-muted)]">
                方案基线：{activePreset ? activePreset.name : '自定义组合'} · {activeSystems.length} 套系统
              </span>
            </div>
            <h1 className="text-xl font-semibold tracking-tight text-[var(--of-text)] md:text-2xl">
              {config?.companyName || 'OmniFactory 智造示范工厂'} · 数字化建设方案与报价
            </h1>
            <p className="mt-1.5 max-w-3xl text-xs leading-relaxed text-[var(--of-text-muted)] md:text-sm">
              面向管理层、投资方与 IT/业务评审委员会的动态生成方案：基于当前启用的 {activeSystems.length} 套系统自动计算
              阶梯报价、SOT 职责边界、实施范围（Diagram 59）与四阶段六门禁验收路径（Diagram 60）。
            </p>
          </div>

          <div className="flex flex-col items-start gap-2 sm:flex-row sm:items-center lg:flex-col lg:items-end">
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={exporting !== null}
                onClick={() => void handleExport('md')}
                className="flex items-center gap-1.5 rounded-lg bg-cyan-600 px-3.5 py-2 text-xs font-medium text-white transition-colors hover:bg-cyan-500 disabled:opacity-60"
              >
                {exporting === 'md' ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Download className="h-3.5 w-3.5" />
                )}
                导出 Markdown 方案书
              </button>
              <button
                type="button"
                disabled={exporting !== null}
                onClick={() => void handleExport('json')}
                className="flex items-center gap-1.5 rounded-lg border border-[var(--of-border-strong)] bg-[var(--of-surface-elevated)] px-3.5 py-2 text-xs font-medium text-[var(--of-text)] hover:border-[var(--of-accent-border)] disabled:opacity-60"
              >
                {exporting === 'json' ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <FileJson className="h-3.5 w-3.5 text-cyan-500" />
                )}
                导出 JSON 配置清单
              </button>
            </div>
            {exportNote && (
              <span className="text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
                {exportNote}
              </span>
            )}
          </div>
        </div>

        {/* Summary KPI Strip */}
        {quote && (
          <div className="mt-5 grid grid-cols-2 gap-3 border-t border-[var(--of-border)] pt-5 md:grid-cols-4">
            <div className="rounded-lg bg-[var(--of-surface-elevated)] p-3.5">
              <div className="text-[11px] text-[var(--of-text-dim)]">折扣后年度订阅</div>
              <div className="mt-1 tabular-nums font-mono text-xl font-bold text-[var(--of-text)]">
                {formatCny(quote.finalAnnualCny)}
              </div>
              <div className="tabular-nums font-mono text-[10px] text-[var(--of-text-dim)]">
                ${quote.finalAnnualUsd.toLocaleString('en-US')} / 年
              </div>
            </div>
            <div className="rounded-lg bg-[var(--of-surface-elevated)] p-3.5">
              <div className="text-[11px] text-[var(--of-text-dim)]">当前套餐等级</div>
              <div className="mt-1 font-mono text-xl font-bold text-sky-600 dark:text-cyan-400">
                {quote.tier}
              </div>
              <div className="text-[10px] text-[var(--of-text-dim)]">
                享 {quote.bundleDiscountPct}% 组合包折扣
              </div>
            </div>
            <div className="rounded-lg bg-[var(--of-surface-elevated)] p-3.5">
              <div className="text-[11px] text-[var(--of-text-dim)]">预计并行实施周期</div>
              <div className="mt-1 tabular-nums font-mono text-xl font-bold text-[var(--of-text)]">
                {quote.estimatedDays} 天
              </div>
              <div className="text-[10px] text-[var(--of-text-dim)]">
                分阶段并行交付波次
              </div>
            </div>
            <div className="rounded-lg bg-[var(--of-surface-elevated)] p-3.5">
              <div className="text-[11px] text-[var(--of-text-dim)]">治理成熟度评分</div>
              <div className="mt-1 tabular-nums font-mono text-xl font-bold text-emerald-600 dark:text-emerald-400">
                {governance?.maturityScore ?? 0}/100
              </div>
              <div className="text-[10px] text-[var(--of-text-dim)]">
                AI Mesh：{quote.aiMeshIncluded ? '已包含' : '选配'}
              </div>
            </div>
          </div>
        )}
      </section>

      {/* Selected Systems Quote Breakdown */}
      <section className="of-surface rounded-xl p-5">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="flex items-center gap-1.5 text-sm font-semibold text-[var(--of-text)]">
            <Layers className="h-4 w-4 text-cyan-500" />
            本期选中系统报价明细（{selectedDefs.length} 套）
          </h2>
          <Link
            to="/composer"
            className="text-xs font-medium text-sky-600 hover:underline dark:text-cyan-400"
          >
            返回编排器调整 →
          </Link>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-[var(--of-border)] text-[11px] text-[var(--of-text-dim)]">
                <th className="py-2 pr-3 font-medium">系统</th>
                <th className="px-3 py-2 font-medium">所属域</th>
                <th className="px-3 py-2 font-medium">核心价值定位</th>
                <th className="px-3 py-2 text-right font-medium">单套年费 (CNY)</th>
                <th className="px-3 py-2 text-right font-medium">单套年费 (USD)</th>
                <th className="py-2 pl-3 text-right font-medium">基准人日</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--of-border)]">
              {selectedDefs.map((sys) => (
                <tr key={sys.code} className="hover:bg-[var(--of-surface-elevated)]">
                  <td className="py-2.5 pr-3 whitespace-nowrap">
                    <span
                      className="mr-2 rounded px-1.5 py-0.5 font-mono text-[10px] font-bold"
                      style={{ backgroundColor: `${sys.color}20`, color: sys.color }}
                    >
                      {sys.code}
                    </span>
                    <span className="font-medium text-[var(--of-text)]">{sys.name}</span>
                  </td>
                  <td className="px-3 py-2.5 whitespace-nowrap text-[var(--of-text-muted)]">
                    {SYSTEM_GROUPS[sys.group].name}
                  </td>
                  <td className="px-3 py-2.5 text-[var(--of-text-muted)]">{sys.tagline}</td>
                  <td className="tabular-nums px-3 py-2.5 text-right font-mono text-[var(--of-text)]">
                    {formatCny(sys.annualBasePriceCny)}
                  </td>
                  <td className="tabular-nums px-3 py-2.5 text-right font-mono text-[var(--of-text-muted)]">
                    ${sys.annualBasePriceUsd.toLocaleString('en-US')}
                  </td>
                  <td className="tabular-nums py-2.5 pl-3 text-right font-mono text-[var(--of-text-muted)]">
                    {sys.implementationDays} d
                  </td>
                </tr>
              ))}
              {quote && selectedDefs.length > 0 && (
                <>
                  <tr className="bg-[var(--of-surface-elevated)] font-medium">
                    <td colSpan={3} className="px-3 py-2.5 text-[var(--of-text-muted)]">
                      牌价小计（组合包折扣 -{quote.bundleDiscountPct}%）
                    </td>
                    <td className="tabular-nums px-3 py-2.5 text-right font-mono line-through text-[var(--of-text-dim)]">
                      {formatCny(quote.annualLicenseCny)}
                    </td>
                    <td className="tabular-nums px-3 py-2.5 text-right font-mono line-through text-[var(--of-text-dim)]">
                      ${quote.annualLicenseUsd.toLocaleString('en-US')}
                    </td>
                    <td className="tabular-nums py-2.5 pl-3 text-right font-mono text-[var(--of-text-dim)]">
                      并行压缩后 {quote.estimatedDays} d
                    </td>
                  </tr>
                  <tr className="bg-[var(--of-accent-soft)] font-semibold">
                    <td colSpan={3} className="px-3 py-3 text-sky-700 dark:text-cyan-300">
                      折后最终年度总价（{quote.tier} 套餐）
                    </td>
                    <td className="tabular-nums px-3 py-3 text-right font-mono text-sm text-sky-700 dark:text-cyan-300">
                      {formatCny(quote.finalAnnualCny)}
                    </td>
                    <td className="tabular-nums px-3 py-3 text-right font-mono text-sm text-sky-700 dark:text-cyan-300">
                      ${quote.finalAnnualUsd.toLocaleString('en-US')}
                    </td>
                    <td className="tabular-nums py-3 pl-3 text-right font-mono text-xs text-sky-700 dark:text-cyan-300">
                      {quote.estimatedDays} 天上线
                    </td>
                  </tr>
                </>
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* 4-Tier Pricing Comparison */}
      <section className="space-y-3">
        <h2 className="text-sm font-semibold text-[var(--of-text)]">
          四档商业订阅梯度对比
        </h2>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {PRICING_TIERS.map((t) => {
            const isCurrent = quote?.tier === t.tier;
            return (
              <div
                key={t.tier}
                className={`rounded-xl border p-4 ${
                  isCurrent
                    ? 'border-[var(--of-accent-border)] bg-[var(--of-accent-soft)] ring-1 ring-[var(--of-accent-border)]'
                    : 'of-surface'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="font-mono text-sm font-bold text-[var(--of-text)]">
                    {t.tier}
                  </span>
                  {isCurrent && (
                    <span className="rounded bg-cyan-600 px-1.5 py-0.5 text-[10px] font-medium text-white">
                      当前方案
                    </span>
                  )}
                </div>
                <div className="mt-2 font-mono text-xl font-bold text-emerald-600 dark:text-emerald-400">
                  -{t.discount}
                </div>
                <div className="text-[11px] text-[var(--of-text-dim)]">{t.range}</div>
                <div className="mt-3 space-y-1.5 border-t border-[var(--of-border)] pt-3 text-[11px] text-[var(--of-text-muted)]">
                  <div>适用：{t.target}</div>
                  <div>AI Mesh：{t.aiMesh}</div>
                  <div>周期：{t.days}</div>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Diagram 59: Project Scope & Responsibility Matrix */}
      <section className="of-surface rounded-xl p-5">
        <h2 className="mb-3 flex items-center gap-1.5 text-sm font-semibold text-[var(--of-text)]">
          <Users className="h-4 w-4 text-cyan-500" />
          项目范围与权责边界矩阵（Diagram 59）
        </h2>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-[var(--of-border)] text-[11px] text-[var(--of-text-dim)]">
                <th className="py-2 pr-3 font-medium">范围类别</th>
                <th className="px-3 py-2 font-medium">主责方</th>
                <th className="px-3 py-2 font-medium">权责与边界说明</th>
                <th className="py-2 pl-3 font-medium">阶段归属</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--of-border)]">
              {SCOPE_MATRIX.map((row) => (
                <tr key={row.category} className="hover:bg-[var(--of-surface-elevated)]">
                  <td className="py-2.5 pr-3 font-semibold whitespace-nowrap text-[var(--of-text)]">
                    {row.category}
                  </td>
                  <td className="px-3 py-2.5 whitespace-nowrap text-[var(--of-text-muted)]">
                    {row.owner}
                  </td>
                  <td className="px-3 py-2.5 text-[var(--of-text-muted)]">{row.scope}</td>
                  <td className="py-2.5 pl-3 whitespace-nowrap">
                    <span className="rounded border border-[var(--of-border-strong)] bg-[var(--of-bg-subtle)] px-2 py-0.5 text-[10px] font-medium text-[var(--of-text)]">
                      {row.phase}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="mt-4 border-t border-[var(--of-border)] pt-4">
          <div className="mb-2 text-xs font-semibold text-[var(--of-text)]">
            4 项核心签收交付物
          </div>
          <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
            {DELIVERABLES.map((item) => (
              <div
                key={item}
                className="flex items-start gap-2 rounded-lg border border-[var(--of-border)] bg-[var(--of-surface-elevated)] px-3 py-2 text-[11px] text-[var(--of-text-muted)]"
              >
                <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-500" />
                <span>{item}</span>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Diagram 60: 4-Stage Rollout Roadmap & 6-Gate Acceptance */}
      <section className="of-surface rounded-xl p-5">
        <h2 className="mb-4 flex items-center gap-1.5 text-sm font-semibold text-[var(--of-text)]">
          <Milestone className="h-4 w-4 text-cyan-500" />
          四阶段实施路线图与六门禁验收标准（Diagram 60）
        </h2>

        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-4">
          {ROLLOUT_STAGES.map((st, idx) => (
            <div
              key={st.stage}
              className="relative rounded-xl border border-[var(--of-border)] bg-[var(--of-surface-elevated)] p-4"
            >
              <div className="flex items-center justify-between">
                <span className="rounded bg-cyan-500/15 px-2 py-0.5 font-mono text-[10px] font-bold text-sky-700 dark:text-cyan-300">
                  {st.stage}
                </span>
                <span className="font-mono text-[10px] text-[var(--of-text-dim)]">
                  {st.duration}
                </span>
              </div>
              <div className="mt-2.5 text-xs font-semibold text-[var(--of-text)]">
                {idx + 1}. {st.title}
              </div>
              <p className="mt-1.5 text-[11px] leading-relaxed text-[var(--of-text-muted)]">
                {st.desc}
              </p>
            </div>
          ))}
        </div>

        <div className="mt-5 border-t border-[var(--of-border)] pt-4">
          <div className="mb-2.5 flex items-center gap-1.5 text-xs font-semibold text-[var(--of-text)]">
            <ShieldCheck className="h-3.5 w-3.5 text-emerald-500" />
            六大质量门禁验收准则（6-Gate Criteria）
          </div>
          <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2 xl:grid-cols-3">
            {ACCEPTANCE_GATES.map((g) => (
              <div
                key={g.gate}
                className="rounded-lg border border-[var(--of-border)] bg-[var(--of-bg-subtle)] p-3"
              >
                <div className="flex items-center gap-2">
                  <span className="rounded border border-emerald-500/30 bg-emerald-500/10 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-emerald-600 dark:text-emerald-400">
                    {g.gate}
                  </span>
                  <span className="text-xs font-semibold text-[var(--of-text)]">{g.title}</span>
                </div>
                <p className="mt-1.5 text-[11px] leading-relaxed text-[var(--of-text-muted)]">
                  {g.criteria}
                </p>
              </div>
            ))}
          </div>
        </div>
      </section>
    </div>
  );
}
