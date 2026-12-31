import type { LineageEdge, LineageNodeType, SystemCode } from '@omnifactory/shared';
import type { AppDatabase } from '../db/database.js';

export interface LineageNodeSummary {
  id: string;
  label: string;
  type: LineageNodeType;
  system: SystemCode;
  role: 'matched' | 'upstream' | 'downstream';
  depth: number;
}

export interface LineageTraceResult {
  query: string;
  matchedNodes: LineageNodeSummary[];
  forwardEdges: LineageEdge[];
  backwardEdges: LineageEdge[];
  nodes: LineageNodeSummary[];
  edges: LineageEdge[];
  impactSummary: string;
  stats: {
    upstreamCount: number;
    downstreamCount: number;
    affectedOrders: string[];
    affectedShipments: string[];
    affectedWorkOrders: string[];
    heldInspections: string[];
  };
}

export function recordWorkflowLineageEdge(
  db: AppDatabase,
  edge: Omit<LineageEdge, 'id' | 'timestamp'> & { timestamp?: string; tenantId?: string },
): LineageEdge {
  return db.addLineageEdge({
    ...edge,
    timestamp: edge.timestamp ?? new Date().toISOString(),
  });
}

export function traceLineage(db: AppDatabase, rawQuery: string): LineageTraceResult {
  const query = rawQuery.trim();
  const allEdges = db.listLineageEdges();

  if (!query) {
    return {
      query: '',
      matchedNodes: [],
      forwardEdges: [],
      backwardEdges: [],
      nodes: [],
      edges: [],
      impactSummary: '请输入批次号、工单号、序列号或订单号进行正反向谱系穿透查询。',
      stats: {
        upstreamCount: 0,
        downstreamCount: 0,
        affectedOrders: [],
        affectedShipments: [],
        affectedWorkOrders: [],
        heldInspections: [],
      },
    };
  }

  const needle = query.toLowerCase();
  const nodeMeta = new Map<
    string,
    { id: string; label: string; type: LineageNodeType; system: SystemCode }
  >();
  const outgoing = new Map<string, LineageEdge[]>();
  const incoming = new Map<string, LineageEdge[]>();

  for (const edge of allEdges) {
    if (!nodeMeta.has(edge.fromNode)) {
      nodeMeta.set(edge.fromNode, {
        id: edge.fromNode,
        label: edge.fromLabel,
        type: edge.fromType,
        system: edge.fromSystem,
      });
    }
    if (!nodeMeta.has(edge.toNode)) {
      nodeMeta.set(edge.toNode, {
        id: edge.toNode,
        label: edge.toLabel,
        type: edge.toType,
        system: edge.toSystem,
      });
    }

    const out = outgoing.get(edge.fromNode) ?? [];
    out.push(edge);
    outgoing.set(edge.fromNode, out);

    const inc = incoming.get(edge.toNode) ?? [];
    inc.push(edge);
    incoming.set(edge.toNode, inc);
  }

  const matchedIds = new Set<string>();
  for (const edge of allEdges) {
    if (
      edge.fromNode.toLowerCase().includes(needle) ||
      edge.fromLabel.toLowerCase().includes(needle)
    ) {
      matchedIds.add(edge.fromNode);
    }
    if (
      edge.toNode.toLowerCase().includes(needle) ||
      edge.toLabel.toLowerCase().includes(needle)
    ) {
      matchedIds.add(edge.toNode);
    }
  }

  if (matchedIds.size === 0) {
    return {
      query,
      matchedNodes: [],
      forwardEdges: [],
      backwardEdges: [],
      nodes: [],
      edges: [],
      impactSummary: `未在谱系图中找到与 "${query}" 匹配的节点。`,
      stats: {
        upstreamCount: 0,
        downstreamCount: 0,
        affectedOrders: [],
        affectedShipments: [],
        affectedWorkOrders: [],
        heldInspections: [],
      },
    };
  }

  const depthMap = new Map<string, number>();
  const roleMap = new Map<string, 'matched' | 'upstream' | 'downstream'>();

  for (const id of matchedIds) {
    depthMap.set(id, 0);
    roleMap.set(id, 'matched');
  }

  const forwardEdgeIds = new Set<string>();
  const forwardEdges: LineageEdge[] = [];
  const fQueue: Array<{ id: string; depth: number }> = Array.from(matchedIds).map((id) => ({
    id,
    depth: 0,
  }));
  const fVisited = new Set<string>(matchedIds);

  while (fQueue.length > 0) {
    const current = fQueue.shift()!;
    const nextEdges = outgoing.get(current.id) ?? [];
    for (const edge of nextEdges) {
      if (!forwardEdgeIds.has(edge.id)) {
        forwardEdgeIds.add(edge.id);
        forwardEdges.push(edge);
      }
      if (!fVisited.has(edge.toNode)) {
        fVisited.add(edge.toNode);
        if (!roleMap.has(edge.toNode)) {
          roleMap.set(edge.toNode, 'downstream');
          depthMap.set(edge.toNode, current.depth + 1);
        }
        fQueue.push({ id: edge.toNode, depth: current.depth + 1 });
      }
    }
  }

  const backwardEdgeIds = new Set<string>();
  const backwardEdges: LineageEdge[] = [];
  const bQueue: Array<{ id: string; depth: number }> = Array.from(matchedIds).map((id) => ({
    id,
    depth: 0,
  }));
  const bVisited = new Set<string>(matchedIds);

  while (bQueue.length > 0) {
    const current = bQueue.shift()!;
    const prevEdges = incoming.get(current.id) ?? [];
    for (const edge of prevEdges) {
      if (!backwardEdgeIds.has(edge.id)) {
        backwardEdgeIds.add(edge.id);
        backwardEdges.push(edge);
      }
      if (!bVisited.has(edge.fromNode)) {
        bVisited.add(edge.fromNode);
        if (!roleMap.has(edge.fromNode)) {
          roleMap.set(edge.fromNode, 'upstream');
          depthMap.set(edge.fromNode, current.depth - 1);
        }
        bQueue.push({ id: edge.fromNode, depth: current.depth - 1 });
      }
    }
  }

  const edgeMap = new Map<string, LineageEdge>();
  for (const e of [...backwardEdges, ...forwardEdges]) {
    edgeMap.set(e.id, e);
  }
  const edges = Array.from(edgeMap.values());

  const nodes: LineageNodeSummary[] = [];
  for (const [id, role] of roleMap.entries()) {
    const meta = nodeMeta.get(id);
    if (!meta) continue;
    nodes.push({
      id: meta.id,
      label: meta.label,
      type: meta.type,
      system: meta.system,
      role,
      depth: depthMap.get(id) ?? 0,
    });
  }
  nodes.sort((a, b) => a.depth - b.depth || a.id.localeCompare(b.id));

  const matchedNodes = nodes.filter((n) => n.role === 'matched');
  const upstreamNodes = nodes.filter((n) => n.role === 'upstream');
  const downstreamNodes = nodes.filter((n) => n.role === 'downstream');

  const affectedOrders = nodes.filter((n) => n.type === 'customer_order').map((n) => n.id);
  const affectedShipments = nodes.filter((n) => n.type === 'shipment').map((n) => n.id);
  const affectedWorkOrders = nodes.filter((n) => n.type === 'work_order').map((n) => n.id);
  const heldInspections = nodes
    .filter((n) => n.type === 'inspection' && n.id.toUpperCase().includes('HOLD'))
    .map((n) => n.id);

  const summaryParts = [
    `命中 ${matchedNodes.length} 个节点（${matchedNodes.map((n) => n.id).join('、')}）`,
    `向上追溯到 ${upstreamNodes.length} 个源头节点`,
    `向下影响 ${downstreamNodes.length} 个关联节点`,
  ];
  if (affectedWorkOrders.length > 0) summaryParts.push(`关联工单: ${affectedWorkOrders.join('、')}`);
  if (heldInspections.length > 0) summaryParts.push(`待检拦截: ${heldInspections.join('、')}`);
  if (affectedShipments.length > 0) summaryParts.push(`涉及发运: ${affectedShipments.join('、')}`);
  if (affectedOrders.length > 0) summaryParts.push(`波及订单: ${affectedOrders.join('、')}`);

  return {
    query,
    matchedNodes,
    forwardEdges,
    backwardEdges,
    nodes,
    edges,
    impactSummary: `${summaryParts.join('；')}。`,
    stats: {
      upstreamCount: upstreamNodes.length,
      downstreamCount: downstreamNodes.length,
      affectedOrders,
      affectedShipments,
      affectedWorkOrders,
      heldInspections,
    },
  };
}
