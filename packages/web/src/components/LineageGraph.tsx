import { useMemo } from 'react';
import {
  ArrowRight,
  Box,
  ClipboardCheck,
  Cpu,
  FileCode2,
  GitCommitHorizontal,
  Layers,
  Package,
  ShoppingCart,
  Truck,
} from 'lucide-react';
import type { LineageEdge, LineageNodeType, SystemCode } from '@omnifactory/shared';

interface LineageNodeItem {
  id: string;
  label: string;
  type: LineageNodeType;
  system: SystemCode;
  quantity?: number;
  unit?: string;
  timestamp?: string;
  role: 'upstream' | 'matched' | 'downstream';
  relation?: string;
}

interface LineageGraphProps {
  matchedNodes: string[];
  backwardEdges: LineageEdge[];
  forwardEdges: LineageEdge[];
  onSelectNode?: (nodeId: string) => void;
}

const NODE_TYPE_META: Record<
  LineageNodeType,
  { label: string; badgeClass: string; borderClass: string; Icon: typeof Box }
> = {
  raw_batch: {
    label: '原料批次',
    badgeClass: 'bg-amber-500/15 text-amber-700 dark:text-amber-300',
    borderClass: 'border-amber-500/40',
    Icon: Package,
  },
  work_order: {
    label: '生产工单',
    badgeClass: 'bg-blue-500/15 text-blue-700 dark:text-blue-300',
    borderClass: 'border-blue-500/40',
    Icon: Layers,
  },
  prod_batch: {
    label: '成品批次',
    badgeClass: 'bg-cyan-500/15 text-cyan-700 dark:text-cyan-300',
    borderClass: 'border-cyan-500/40',
    Icon: Box,
  },
  serial: {
    label: '序列号',
    badgeClass: 'bg-indigo-500/15 text-indigo-700 dark:text-indigo-300',
    borderClass: 'border-indigo-500/40',
    Icon: Cpu,
  },
  inspection: {
    label: '质检/实验',
    badgeClass: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
    borderClass: 'border-emerald-500/40',
    Icon: ClipboardCheck,
  },
  shipment: {
    label: '发运运单',
    badgeClass: 'bg-sky-500/15 text-sky-700 dark:text-sky-300',
    borderClass: 'border-sky-500/40',
    Icon: Truck,
  },
  customer_order: {
    label: '客户订单',
    badgeClass: 'bg-violet-500/15 text-violet-700 dark:text-violet-300',
    borderClass: 'border-violet-500/40',
    Icon: ShoppingCart,
  },
  ecn: {
    label: '工程变更',
    badgeClass: 'bg-rose-500/15 text-rose-700 dark:text-rose-300',
    borderClass: 'border-rose-500/40',
    Icon: FileCode2,
  },
};

function formatShortTime(ts?: string): string {
  if (!ts) return '';
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return ts.slice(0, 16);
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mi = String(d.getMinutes()).padStart(2, '0');
  return `${mm}-${dd} ${hh}:${mi}`;
}

export function LineageGraph({
  matchedNodes,
  backwardEdges,
  forwardEdges,
  onSelectNode,
}: LineageGraphProps) {
  const { upstreamNodes, centerNodes, downstreamNodes } = useMemo(() => {
    const matchedSet = new Set(matchedNodes);
    const nodeMap = new Map<string, LineageNodeItem>();

    const touch = (
      id: string,
      label: string,
      type: LineageNodeType,
      system: SystemCode,
      role: 'upstream' | 'matched' | 'downstream',
      extra?: { quantity?: number; unit?: string; timestamp?: string; relation?: string },
    ) => {
      const existing = nodeMap.get(id);
      const nextRole = matchedSet.has(id) ? 'matched' : existing?.role === 'matched' ? 'matched' : role;
      nodeMap.set(id, {
        id,
        label: label || existing?.label || id,
        type: type || existing?.type || 'prod_batch',
        system: system || existing?.system || 'MES',
        quantity: extra?.quantity ?? existing?.quantity,
        unit: extra?.unit ?? existing?.unit,
        timestamp: extra?.timestamp ?? existing?.timestamp,
        relation: extra?.relation ?? existing?.relation,
        role: nextRole,
      });
    };

    for (const e of backwardEdges) {
      touch(e.fromNode, e.fromLabel, e.fromType, e.fromSystem, 'upstream', {
        quantity: e.quantity,
        unit: e.unit,
        timestamp: e.timestamp,
        relation: e.relation,
      });
      touch(e.toNode, e.toLabel, e.toType, e.toSystem, matchedSet.has(e.toNode) ? 'matched' : 'upstream', {
        quantity: e.quantity,
        unit: e.unit,
        timestamp: e.timestamp,
      });
    }

    for (const e of forwardEdges) {
      touch(e.fromNode, e.fromLabel, e.fromType, e.fromSystem, matchedSet.has(e.fromNode) ? 'matched' : 'downstream', {
        quantity: e.quantity,
        unit: e.unit,
        timestamp: e.timestamp,
      });
      touch(e.toNode, e.toLabel, e.toType, e.toSystem, 'downstream', {
        quantity: e.quantity,
        unit: e.unit,
        timestamp: e.timestamp,
        relation: e.relation,
      });
    }

    // Ensure every matched node exists even if isolated
    for (const mId of matchedNodes) {
      if (!nodeMap.has(mId)) {
        nodeMap.set(mId, {
          id: mId,
          label: mId,
          type: 'prod_batch',
          system: 'MES',
          role: 'matched',
        });
      }
    }

    const upstream: LineageNodeItem[] = [];
    const center: LineageNodeItem[] = [];
    const downstream: LineageNodeItem[] = [];

    for (const item of nodeMap.values()) {
      if (item.role === 'matched') center.push(item);
      else if (item.role === 'upstream') upstream.push(item);
      else downstream.push(item);
    }

    return { upstreamNodes: upstream, centerNodes: center, downstreamNodes: downstream };
  }, [matchedNodes, backwardEdges, forwardEdges]);

  const totalNodes = upstreamNodes.length + centerNodes.length + downstreamNodes.length;

  if (totalNodes === 0) {
    return (
      <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-slate-300 bg-slate-50/70 py-14 text-center dark:border-slate-700 dark:bg-slate-900/50">
        <GitCommitHorizontal className="mb-2 h-8 w-8 text-slate-400" />
        <p className="text-sm font-medium text-slate-700 dark:text-slate-300">未找到匹配的追溯节点</p>
        <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
          试试搜索 <span className="font-mono">RM-CTRL-202604A</span>、<span className="font-mono">WO-70</span> 或 <span className="font-mono">SN-7001</span>
        </p>
      </div>
    );
  }

  const renderNodeCard = (node: LineageNodeItem, highlight: boolean) => {
    const meta = NODE_TYPE_META[node.type] ?? NODE_TYPE_META.prod_batch;
    const Icon = meta.Icon;
    return (
      <button
        key={node.id}
        type="button"
        onClick={() => onSelectNode?.(node.id)}
        className={`group w-full rounded-xl border p-3 text-left transition-all ${
          highlight
            ? 'border-cyan-500 bg-cyan-500/10 ring-2 ring-cyan-500/25 shadow-sm'
            : `bg-white hover:border-cyan-400 hover:shadow-md dark:bg-slate-900 ${meta.borderClass}`
        }`}
      >
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <span className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-semibold ${meta.badgeClass}`}>
              <Icon className="h-3 w-3" />
              {meta.label}
            </span>
            <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-slate-700 dark:bg-slate-800 dark:text-slate-300">
              {node.system}
            </span>
          </div>
          {node.quantity !== undefined && (
            <span className="font-mono text-[11px] font-semibold text-slate-700 dark:text-slate-200">
              {node.quantity}
              {node.unit ?? ''}
            </span>
          )}
        </div>

        <div className="mt-2 font-mono text-xs font-bold text-slate-900 group-hover:text-cyan-600 dark:text-slate-100 dark:group-hover:text-cyan-400">
          {node.id}
        </div>
        <div className="mt-0.5 text-xs text-slate-600 dark:text-slate-300 line-clamp-2">
          {node.label}
        </div>

        <div className="mt-2 flex items-center justify-between text-[10px] text-slate-400">
          <span>{node.relation ? `关系: ${node.relation}` : highlight ? '当前定位节点' : '点击重新居中追溯'}</span>
          {node.timestamp && <span className="font-mono">{formatShortTime(node.timestamp)}</span>}
        </div>
      </button>
    );
  };

  return (
    <div className="space-y-4">
      {/* 3-Column Trace Flow */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[1fr_auto_1fr_auto_1fr] lg:items-start">
        {/* Upstream */}
        <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 dark:border-slate-800 dark:bg-slate-950/50">
          <div className="mb-2.5 flex items-center justify-between">
            <span className="text-xs font-semibold text-amber-700 dark:text-amber-400">
              ← 反向追溯 · 上游来源
            </span>
            <span className="rounded-full bg-amber-500/15 px-2 py-0.5 font-mono text-[10px] font-semibold text-amber-700 dark:text-amber-300">
              {upstreamNodes.length} 节点 / {backwardEdges.length} 边
            </span>
          </div>
          {upstreamNodes.length === 0 ? (
            <div className="rounded-lg border border-dashed border-slate-300 py-8 text-center text-xs text-slate-400 dark:border-slate-700">
              已到达供应链起点
            </div>
          ) : (
            <div className="space-y-2.5">
              {upstreamNodes.map((n) => renderNodeCard(n, false))}
            </div>
          )}
        </div>

        {/* Connector Arrow 1 */}
        <div className="hidden lg:flex h-full min-h-[120px] items-center justify-center pt-10">
          <div className="flex flex-col items-center gap-1 text-slate-400">
            <ArrowRight className="h-5 w-5 text-amber-500" />
            <span className="text-[10px] font-mono">投入/变更</span>
          </div>
        </div>

        {/* Matched Center */}
        <div className="rounded-xl border border-cyan-500/40 bg-cyan-500/5 p-3">
          <div className="mb-2.5 flex items-center justify-between">
            <span className="text-xs font-semibold text-cyan-700 dark:text-cyan-300">
              ◎ 定位中心节点
            </span>
            <span className="rounded-full bg-cyan-500/20 px-2 py-0.5 font-mono text-[10px] font-semibold text-cyan-700 dark:text-cyan-200">
              {centerNodes.length} 命中
            </span>
          </div>
          <div className="space-y-2.5">
            {centerNodes.map((n) => renderNodeCard(n, true))}
          </div>
        </div>

        {/* Connector Arrow 2 */}
        <div className="hidden lg:flex h-full min-h-[120px] items-center justify-center pt-10">
          <div className="flex flex-col items-center gap-1 text-slate-400">
            <ArrowRight className="h-5 w-5 text-emerald-500" />
            <span className="text-[10px] font-mono">产出/流转</span>
          </div>
        </div>

        {/* Downstream */}
        <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 dark:border-slate-800 dark:bg-slate-950/50">
          <div className="mb-2.5 flex items-center justify-between">
            <span className="text-xs font-semibold text-emerald-700 dark:text-emerald-400">
              正向追溯 · 下游影响 →
            </span>
            <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 font-mono text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
              {downstreamNodes.length} 节点 / {forwardEdges.length} 边
            </span>
          </div>
          {downstreamNodes.length === 0 ? (
            <div className="rounded-lg border border-dashed border-slate-300 py-8 text-center text-xs text-slate-400 dark:border-slate-700">
              已到达客户交付终点
            </div>
          ) : (
            <div className="space-y-2.5">
              {downstreamNodes.map((n) => renderNodeCard(n, false))}
            </div>
          )}
        </div>
      </div>

      {/* Edge Chain Ledger */}
      {(backwardEdges.length > 0 || forwardEdges.length > 0) && (
        <div className="rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900 overflow-hidden">
          <div className="border-b border-slate-200 px-4 py-2 text-xs font-semibold text-slate-700 dark:border-slate-800 dark:text-slate-300">
            图谱关联边明细 ({backwardEdges.length + forwardEdges.length} 条)
          </div>
          <div className="divide-y divide-slate-100 dark:divide-slate-800/80 max-h-56 overflow-y-auto">
            {[
              ...backwardEdges.map((e) => ({ ...e, dir: '上游' as const })),
              ...forwardEdges.map((e) => ({ ...e, dir: '下游' as const })),
            ].map((edge) => (
              <div
                key={`${edge.dir}-${edge.id}`}
                className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 text-xs hover:bg-slate-50 dark:hover:bg-slate-800/40"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                      edge.dir === '上游'
                        ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                        : 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                    }`}
                  >
                    {edge.dir}
                  </span>
                  <button
                    type="button"
                    onClick={() => onSelectNode?.(edge.fromNode)}
                    className="font-mono font-semibold text-slate-800 hover:text-cyan-600 dark:text-slate-200 dark:hover:text-cyan-400"
                  >
                    {edge.fromNode}
                  </button>
                  <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-500 dark:bg-slate-800 dark:text-slate-400">
                    {edge.relation}
                  </span>
                  <button
                    type="button"
                    onClick={() => onSelectNode?.(edge.toNode)}
                    className="font-mono font-semibold text-slate-800 hover:text-cyan-600 dark:text-slate-200 dark:hover:text-cyan-400"
                  >
                    {edge.toNode}
                  </button>
                </div>
                <div className="flex items-center gap-3 font-mono text-[11px] text-slate-500 dark:text-slate-400">
                  {edge.quantity !== undefined && (
                    <span>
                      {edge.quantity}
                      {edge.unit ?? ''}
                    </span>
                  )}
                  <span>{formatShortTime(edge.timestamp)}</span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
