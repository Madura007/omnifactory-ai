import { useMemo, useState } from 'react';
import {
  Check,
  ExternalLink,
  Layers,
  Minus,
  MousePointerClick,
} from 'lucide-react';
import {
  SYSTEM_GROUPS,
  SYSTEM_MAP,
  type GovernanceReport,
  type IntegrationLink,
  type SystemCode,
  type SystemGroup,
} from '@omnifactory/shared';

interface SystemTopologyGraphProps {
  selectedSystems: SystemCode[];
  governance: GovernanceReport;
  onToggleSystem?: (code: SystemCode) => void;
  onOpenSystem?: (code: SystemCode) => void;
}

interface NodePosition {
  code: SystemCode;
  x: number;
  y: number;
  w: number;
  h: number;
}

const NODE_W = 132;
const NODE_H = 58;
const VIEW_W = 1060;
const VIEW_H = 520;

// Clean 5-domain layered industrial architecture map
// Top: planning (4), Left: commercial (3), Center: shopfloor (3), Right: logistics (3), Bottom: quality (2) + ERP bridge
// Actually count: planning=4 (MDM, SCM, ERP, APS), commercial=4 (CRM, OMS, PLM, SRM),
// shopfloor=3 (SCADA, MES, EAM), logistics=3 (WMS, WCS, TMS), quality=2 (QMS, LIMS) => 16 total!
const NODE_COORDS: Record<SystemCode, { x: number; y: number }> = {
  // Planning & Backbone (Top band)
  MDM: { x: 190, y: 40 },
  SCM: { x: 375, y: 40 },
  ERP: { x: 560, y: 40 },
  APS: { x: 745, y: 40 },

  // R&D & Commercial (Left column)
  CRM: { x: 42, y: 145 },
  OMS: { x: 42, y: 230 },
  PLM: { x: 42, y: 315 },
  SRM: { x: 42, y: 400 },

  // Shopfloor & Assets (Center hub)
  SCADA: { x: 464, y: 170 },
  MES: { x: 464, y: 256 },
  EAM: { x: 464, y: 342 },

  // Logistics & Fulfillment (Right column)
  WMS: { x: 884, y: 165 },
  WCS: { x: 884, y: 256 },
  TMS: { x: 884, y: 347 },

  // Quality & Lab (Bottom center)
  QMS: { x: 368, y: 438 },
  LIMS: { x: 560, y: 438 },
};

const GROUP_ZONES: {
  group: SystemGroup;
  x: number;
  y: number;
  w: number;
  h: number;
  labelX: number;
  labelY: number;
}[] = [
  { group: 'planning', x: 168, y: 16, w: 730, h: 98, labelX: 182, labelY: 32 },
  { group: 'commercial', x: 24, y: 122, w: 168, h: 356, labelX: 38, labelY: 138 },
  { group: 'shopfloor', x: 430, y: 142, w: 200, h: 274, labelX: 444, labelY: 158 },
  { group: 'logistics', x: 862, y: 142, w: 176, h: 280, labelX: 876, labelY: 158 },
  { group: 'quality', x: 344, y: 420, w: 372, h: 90, labelX: 358, labelY: 434 },
];

function getAnchorPair(a: NodePosition, b: NodePosition): { x1: number; y1: number; x2: number; y2: number; cx1: number; cy1: number; cx2: number; cy2: number } {
  const acx = a.x + a.w / 2;
  const acy = a.y + a.h / 2;
  const bcx = b.x + b.w / 2;
  const bcy = b.y + b.h / 2;
  const dx = bcx - acx;
  const dy = bcy - acy;

  let x1 = acx;
  let y1 = acy;
  let x2 = bcx;
  let y2 = bcy;

  if (Math.abs(dx) > Math.abs(dy) * 1.15) {
    if (dx > 0) {
      x1 = a.x + a.w;
      x2 = b.x;
    } else {
      x1 = a.x;
      x2 = b.x + b.w;
    }
    const offset = Math.max(40, Math.abs(x2 - x1) * 0.42);
    const dir = dx > 0 ? 1 : -1;
    return { x1, y1, x2, y2, cx1: x1 + dir * offset, cy1: y1, cx2: x2 - dir * offset, cy2: y2 };
  }

  if (dy > 0) {
    y1 = a.y + a.h;
    y2 = b.y;
  } else {
    y1 = a.y;
    y2 = b.y + b.h;
  }
  const offset = Math.max(32, Math.abs(y2 - y1) * 0.42);
  const dir = dy > 0 ? 1 : -1;
  return { x1, y1, x2, y2, cx1: x1, cy1: y1 + dir * offset, cx2: x2, cy2: y2 - dir * offset };
}

function getEdgeKey(link: IntegrationLink): string {
  return `${link.from}->${link.to}:${link.label}`;
}

export function SystemTopologyGraph({
  selectedSystems,
  governance,
  onToggleSystem,
  onOpenSystem,
}: SystemTopologyGraphProps) {
  const [hoveredCode, setHoveredCode] = useState<SystemCode | null>(null);
  const [hoveredLinkKey, setHoveredLinkKey] = useState<string | null>(null);

  const selectedSet = useMemo(() => new Set<SystemCode>(selectedSystems), [selectedSystems]);

  const positions = useMemo<Record<SystemCode, NodePosition>>(() => {
    const out = {} as Record<SystemCode, NodePosition>;
    (Object.keys(NODE_COORDS) as SystemCode[]).forEach((code) => {
      out[code] = {
        code,
        x: NODE_COORDS[code].x,
        y: NODE_COORDS[code].y,
        w: NODE_W,
        h: NODE_H,
      };
    });
    return out;
  }, []);

  const linkCounts = useMemo(() => {
    let active = 0;
    let fallback = 0;
    let inactive = 0;
    for (const l of governance.links) {
      if (l.status === 'active') active++;
      else if (l.status === 'fallback') fallback++;
      else inactive++;
    }
    return { active, fallback, inactive };
  }, [governance.links]);

  const hoveredDef = hoveredCode ? SYSTEM_MAP[hoveredCode] : null;
  const hoveredLinks = useMemo(() => {
    if (!hoveredCode) return { inCount: 0, outCount: 0 };
    let inCount = 0;
    let outCount = 0;
    for (const l of governance.links) {
      if (l.to === hoveredCode && l.status !== 'inactive') inCount++;
      if (l.from === hoveredCode && l.status !== 'inactive') outCount++;
    }
    return { inCount, outCount };
  }, [governance.links, hoveredCode]);

  const activeLinkObj = useMemo(() => {
    if (!hoveredLinkKey) return null;
    return governance.links.find((l) => getEdgeKey(l) === hoveredLinkKey) ?? null;
  }, [governance.links, hoveredLinkKey]);

  // Draw inactive links underneath, fallback in middle, active on top
  const sortedLinks = useMemo(() => {
    const rank = { inactive: 0, fallback: 1, active: 2 };
    return [...governance.links].sort((a, b) => rank[a.status] - rank[b.status]);
  }, [governance.links]);

  return (
    <div className="rounded-xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900/90 overflow-hidden">
      {/* Header & Legend */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-4 py-3 dark:border-slate-800">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-cyan-500/10 text-cyan-600 dark:text-cyan-400">
            <Layers className="h-4 w-4" />
          </div>
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              16 系统动态集成拓扑图
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              单击节点切换启停 · 双击或点右上图标进入工作台
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3 text-[11px] font-medium text-slate-600 dark:text-slate-300">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-0.5 w-5 rounded bg-cyan-500" />
            激活直连 ({linkCounts.active})
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-0 w-5 border-t-2 border-dashed border-amber-500" />
            降级兜底 ({linkCounts.fallback})
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-0.5 w-5 rounded bg-slate-300 dark:bg-slate-700" />
            未激活 ({linkCounts.inactive})
          </span>
          <span className="inline-flex items-center gap-1 text-slate-400">
            <Minus className="h-3 w-3 rotate-90" />
            已启用 {selectedSystems.length}/16
          </span>
        </div>
      </div>

      {/* SVG Canvas */}
      <div className="relative bg-slate-50/70 dark:bg-slate-950/60 overflow-x-auto">
        <style>{`
          @keyframes topoDash {
            from { stroke-dashoffset: 18; }
            to { stroke-dashoffset: 0; }
          }
          .topo-edge-active {
            stroke-dasharray: 6 6;
            animation: topoDash 1.8s linear infinite;
          }
        `}</style>
        <svg
          viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}
          className="w-full min-w-[780px] h-auto select-none"
          role="img"
          aria-label="OmniFactory 16系统集成拓扑图"
        >
          <defs>
            <marker id="arrow-active" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
              <path d="M 0 1.5 L 8.5 5 L 0 8.5 z" fill="#06b6d4" />
            </marker>
            <marker id="arrow-fallback" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
              <path d="M 0 1.5 L 8.5 5 L 0 8.5 z" fill="#f59e0b" />
            </marker>
            <marker id="arrow-inactive" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse">
              <path d="M 0 1.5 L 8.5 5 L 0 8.5 z" fill="#64748b" opacity="0.4" />
            </marker>
            <pattern id="topo-grid" width="24" height="24" patternUnits="userSpaceOnUse">
              <path d="M 24 0 L 0 0 0 24" fill="none" stroke="currentColor" strokeWidth="0.6" className="text-slate-200/80 dark:text-slate-800/60" />
            </pattern>
          </defs>

          <rect width={VIEW_W} height={VIEW_H} fill="url(#topo-grid)" />

          {/* Domain background zones */}
          {GROUP_ZONES.map((z) => {
            const grp = SYSTEM_GROUPS[z.group];
            return (
              <g key={z.group}>
                <rect
                  x={z.x}
                  y={z.y}
                  width={z.w}
                  height={z.h}
                  rx={14}
                  fill={grp.color}
                  fillOpacity={0.04}
                  stroke={grp.color}
                  strokeOpacity={0.22}
                  strokeWidth={1}
                  strokeDasharray="4 4"
                />
                <text
                  x={z.labelX}
                  y={z.labelY}
                  fontSize="10.5"
                  fontWeight="600"
                  fill={grp.color}
                  opacity={0.9}
                >
                  {grp.name} · {grp.englishName}
                </text>
              </g>
            );
          })}

          {/* Links */}
          <g>
            {sortedLinks.map((link) => {
              const a = positions[link.from];
              const b = positions[link.to];
              if (!a || !b) return null;
              const key = getEdgeKey(link);
              const { x1, y1, x2, y2, cx1, cy1, cx2, cy2 } = getAnchorPair(a, b);
              const d = `M ${x1} ${y1} C ${cx1} ${cy1}, ${cx2} ${cy2}, ${x2} ${y2}`;

              const isConnected = hoveredCode ? link.from === hoveredCode || link.to === hoveredCode : false;
              const isLinkHovered = hoveredLinkKey === key;
              const dimmed = hoveredCode !== null && !isConnected;

              let stroke = '#64748b';
              let strokeWidth = 1.1;
              let opacity = dimmed ? 0.1 : 0.25;
              let marker = 'url(#arrow-inactive)';
              let dash: string | undefined;

              if (link.status === 'active') {
                stroke = '#06b6d4';
                strokeWidth = isConnected || isLinkHovered ? 2.4 : 1.5;
                opacity = dimmed ? 0.14 : isConnected || isLinkHovered ? 1 : 0.72;
                marker = 'url(#arrow-active)';
              } else if (link.status === 'fallback') {
                stroke = '#f59e0b';
                strokeWidth = isConnected || isLinkHovered ? 2.2 : 1.5;
                opacity = dimmed ? 0.14 : isConnected || isLinkHovered ? 1 : 0.78;
                marker = 'url(#arrow-fallback)';
                dash = '6 4';
              }

              return (
                <g
                  key={key}
                  onMouseEnter={() => setHoveredLinkKey(key)}
                  onMouseLeave={() => setHoveredLinkKey(null)}
                  className="cursor-pointer"
                >
                  {/* Wide invisible hit target */}
                  <path d={d} fill="none" stroke="transparent" strokeWidth={12} />
                  <path
                    d={d}
                    fill="none"
                    stroke={stroke}
                    strokeWidth={strokeWidth}
                    strokeOpacity={opacity}
                    strokeDasharray={dash}
                    markerEnd={marker}
                    className={link.status === 'active' && (isConnected || isLinkHovered) ? 'topo-edge-active' : undefined}
                    style={{ transition: 'stroke-opacity 180ms, stroke-width 180ms' }}
                  />
                </g>
              );
            })}
          </g>

          {/* Nodes */}
          {(Object.keys(positions) as SystemCode[]).map((code) => {
            const pos = positions[code];
            const sys = SYSTEM_MAP[code];
            const enabled = selectedSet.has(code);
            const isHovered = hoveredCode === code;
            const connectedToHover =
              hoveredCode !== null &&
              hoveredCode !== code &&
              governance.links.some(
                (l) =>
                  l.status !== 'inactive' &&
                  ((l.from === hoveredCode && l.to === code) || (l.to === hoveredCode && l.from === code)),
              );
            const dimmed = hoveredCode !== null && !isHovered && !connectedToHover;

            return (
              <g
                key={code}
                transform={`translate(${pos.x}, ${pos.y})`}
                onMouseEnter={() => setHoveredCode(code)}
                onMouseLeave={() => setHoveredCode(null)}
                onClick={() => onToggleSystem?.(code)}
                onDoubleClick={(e) => {
                  e.stopPropagation();
                  onOpenSystem?.(code);
                }}
                className="cursor-pointer"
                style={{
                  opacity: dimmed ? 0.35 : 1,
                  transition: 'opacity 180ms ease',
                }}
              >
                {/* Enabled subtle glow */}
                {enabled && (
                  <rect
                    x={-2}
                    y={-2}
                    width={pos.w + 4}
                    height={pos.h + 4}
                    rx={12}
                    fill="none"
                    stroke={sys.color}
                    strokeWidth={isHovered ? 2.2 : 1.1}
                    strokeOpacity={isHovered ? 0.55 : 0.22}
                  />
                )}

                {/* Main node card */}
                <rect
                  x={0}
                  y={0}
                  width={pos.w}
                  height={pos.h}
                  rx={10}
                  className={
                    enabled
                      ? 'fill-white dark:fill-slate-900'
                      : 'fill-slate-100/90 dark:fill-slate-900/40'
                  }
                  stroke={enabled ? sys.color : '#64748b'}
                  strokeWidth={isHovered ? 2 : enabled ? 1.5 : 1}
                  strokeDasharray={enabled ? undefined : '4 3'}
                  strokeOpacity={enabled ? 0.95 : 0.45}
                />

                {/* Top accent bar */}
                {enabled && (
                  <rect
                    x={0}
                    y={0}
                    width={pos.w}
                    height={4}
                    rx={2}
                    fill={sys.color}
                    opacity={0.9}
                  />
                )}

                {/* System code */}
                <text
                  x={11}
                  y={25}
                  fontSize="12.5"
                  fontWeight="700"
                  fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                  className={enabled ? 'fill-slate-900 dark:fill-slate-100' : 'fill-slate-400 dark:fill-slate-500'}
                >
                  {sys.code}
                </text>

                {/* Chinese name (truncated safely) */}
                <text
                  x={11}
                  y={43}
                  fontSize="10.5"
                  className={enabled ? 'fill-slate-600 dark:fill-slate-300' : 'fill-slate-400 dark:fill-slate-500'}
                >
                  {sys.name.length > 8 ? `${sys.name.slice(0, 7)}…` : sys.name}
                </text>

                {/* Check badge when enabled */}
                {enabled && (
                  <g transform={`translate(${pos.w - 24}, 10)`}>
                    <circle cx={8} cy={8} r={7.5} fill={sys.color} />
                    <path
                      d="M 4.8 8.2 L 7.1 10.5 L 11.4 5.8"
                      fill="none"
                      stroke="#ffffff"
                      strokeWidth={1.8}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </g>
                )}

                {/* Quick open icon button on hover */}
                {onOpenSystem && isHovered && (
                  <g
                    transform={`translate(${pos.w - 24}, ${pos.h - 22})`}
                    onClick={(e) => {
                      e.stopPropagation();
                      onOpenSystem(code);
                    }}
                  >
                    <rect
                      x={0}
                      y={0}
                      width={18}
                      height={16}
                      rx={4}
                      className="fill-slate-100 dark:fill-slate-800"
                      stroke={sys.color}
                      strokeWidth={1}
                    />
                    <path
                      d="M 6 10.5 L 12 4.5 M 8.5 4.5 H 12 V 8"
                      fill="none"
                      stroke={sys.color}
                      strokeWidth={1.3}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </g>
                )}
              </g>
            );
          })}
        </svg>

        {/* Bottom inspector bar (zero overlap with nodes) */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 bg-white/95 px-4 py-2.5 text-xs dark:border-slate-800 dark:bg-slate-900/95">
          {hoveredDef ? (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
              <span
                className="inline-flex items-center gap-1.5 rounded-md px-2 py-0.5 font-mono font-semibold text-white"
                style={{ backgroundColor: hoveredDef.color }}
              >
                {hoveredDef.code}
                {selectedSet.has(hoveredDef.code) && <Check className="h-3 w-3" />}
              </span>
              <span className="font-medium text-slate-900 dark:text-slate-100">
                {hoveredDef.name}
              </span>
              <span className="text-slate-500 dark:text-slate-400">
                {hoveredDef.tagline}
              </span>
              <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                主键: {hoveredDef.primaryKeys.join(' · ')}
              </span>
              <span className="text-[11px] text-cyan-600 dark:text-cyan-400">
                上游 {hoveredLinks.inCount} · 下游 {hoveredLinks.outCount}
              </span>
            </div>
          ) : activeLinkObj ? (
            <div className="flex flex-wrap items-center gap-3">
              <span
                className={`rounded px-2 py-0.5 font-semibold ${
                  activeLinkObj.status === 'active'
                    ? 'bg-cyan-500/15 text-cyan-700 dark:text-cyan-300'
                    : activeLinkObj.status === 'fallback'
                    ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                    : 'bg-slate-500/15 text-slate-600 dark:text-slate-400'
                }`}
              >
                {activeLinkObj.status === 'active'
                  ? '激活直连'
                  : activeLinkObj.status === 'fallback'
                  ? '降级兜底'
                  : '未激活'}
              </span>
              <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                {activeLinkObj.from} → {activeLinkObj.to}
              </span>
              <span className="text-slate-600 dark:text-slate-300">{activeLinkObj.label}</span>
              <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] text-slate-500 dark:bg-slate-800 dark:text-slate-400">
                {activeLinkObj.mode}
              </span>
              {activeLinkObj.ownerNote && (
                <span className="text-slate-500 dark:text-slate-400">· {activeLinkObj.ownerNote}</span>
              )}
            </div>
          ) : (
            <div className="flex items-center gap-2 text-slate-500 dark:text-slate-400">
              <MousePointerClick className="h-3.5 w-3.5" />
              <span>悬停任意系统节点或连线查看业务口径、主键契约与接口模式</span>
            </div>
          )}

          {hoveredDef && onOpenSystem && (
            <button
              type="button"
              onClick={() => onOpenSystem(hoveredDef.code)}
              className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:border-cyan-500 hover:text-cyan-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:text-cyan-400"
            >
              打开 {hoveredDef.code} 工作台
              <ExternalLink className="h-3 w-3" />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
