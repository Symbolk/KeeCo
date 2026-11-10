import type { Connection, Edge, Node } from '@xyflow/react';
import type { ProtocolRouteEdge, ProtocolRouteStrategy } from '../../shared/api/types';
import {
  PROTOCOL_ROUTE_PROTOCOLS,
  normalizeProtocolRouteProtocol,
  protocolRouteProtocolLabel,
  protocolRouteStrategyLabel
} from '../../shared/domain/protocolRouteGraph';

const PROTOCOL_ROUTE_FLOW_LAYOUT = {
  originX: 8,
  originY: 8,
  zonePaddingX: 16,
  zonePaddingY: 36,
  protocolNodeWidth: 148,
  gatewayWidth: 168,
  zoneGap: 48,
  rowGap: 64,
  protocolNodeHalfHeight: 18
} as const;

/** Semantic internal modules shown inside the Gateway zone (not interactive). */
const GATEWAY_FLOW_MODULES = ['Auth', 'Quota', 'Billing', 'Trace'] as const;

type ProtocolFlowNodeKind = 'ingress' | 'upstream' | 'client-group' | 'provider-group' | 'gateway';
/** Visual hops only — zone groups / gateway are semantic, not connection targets. */
type ProtocolFlowHop = 'open-route' | 'reject-direct';

export type ProtocolFlowNodeData = {
  label: string;
  kind: ProtocolFlowNodeKind;
  protocol?: string;
  providerLabel?: string;
  protocols?: string[];
  /** Gateway-zone module chips (Auth / Quota / Billing / Trace). */
  modules?: readonly string[];
};

export type ProtocolFlowVerifyStatus = 'ok' | 'failed' | 'skipped' | 'idle' | 'verifying';

export type ProtocolFlowEdgeData = {
  ingressProtocol: string;
  upstreamProtocol: string;
  strategy: ProtocolRouteStrategy;
  hop: ProtocolFlowHop;
  showLabel?: boolean;
  emphasized?: boolean;
  verifyStatus?: ProtocolFlowVerifyStatus;
  verifyMessage?: string;
  verifyCode?: string;
  /** Bubble card visibility; independent of edge verify coloring. */
  showVerifyBubble?: boolean;
};

function ingressNodeId(protocol: string) {
  return `ingress:${protocol}`;
}

function upstreamNodeId(protocol: string) {
  return `upstream:${protocol}`;
}

function clientGroupNodeId() {
  return 'client-group';
}

function providerGroupNodeId() {
  return 'provider-group';
}

function gatewayNodeId() {
  return 'gateway';
}

function flowPathEdgeId(ingress: string, upstream: string, hop: ProtocolFlowHop) {
  return `path:${ingress}->${upstream}:${hop}`;
}

export function parseIngressNodeId(id: string): string | undefined {
  return id.startsWith('ingress:') ? id.slice('ingress:'.length) : undefined;
}

export function parseUpstreamNodeId(id: string): string | undefined {
  return id.startsWith('upstream:') ? id.slice('upstream:'.length) : undefined;
}

export function defaultOpenStrategy(ingress: string, upstream: string): ProtocolRouteStrategy {
  return ingress === upstream ? 'native' : 'pass';
}

/** Real edit action: connect client protocol → upstream protocol. Hub is visual only. */
export function isValidProtocolFlowConnection(connection: {
  source?: string | null;
  target?: string | null;
}): boolean {
  const source = connection.source ?? '';
  const target = connection.target ?? '';
  return Boolean(parseIngressNodeId(source) && parseUpstreamNodeId(target));
}

export function resolveOpenRouteConnection(connection: Connection): {
  ingress: string;
  upstream: string;
} | null {
  const ingress = parseIngressNodeId(connection.source ?? '');
  const upstream = parseUpstreamNodeId(connection.target ?? '');
  if (!ingress || !upstream) return null;
  return { ingress, upstream };
}

function resolveProviderFlowLabel(providerName?: string | null): string {
  const trimmed = providerName?.trim();
  return trimmed || '供应商';
}

function zoneSize(protocolCount: number) {
  const { zonePaddingX, zonePaddingY, protocolNodeWidth, rowGap } = PROTOCOL_ROUTE_FLOW_LAYOUT;
  const stackHeight = Math.max(protocolCount, 1) * rowGap;
  return {
    width: zonePaddingX * 2 + protocolNodeWidth,
    height: zonePaddingY * 2 + stackHeight,
    stackHeight
  };
}

export function buildProtocolRouteFlowNodes(
  protocols: string[],
  options?: { providerName?: string | null }
): Node<ProtocolFlowNodeData>[] {
  const {
    originX,
    originY,
    zonePaddingX,
    zonePaddingY,
    protocolNodeWidth,
    gatewayWidth,
    zoneGap,
    rowGap,
    protocolNodeHalfHeight
  } = PROTOCOL_ROUTE_FLOW_LAYOUT;
  const providerLabel = resolveProviderFlowLabel(options?.providerName);
  const { width: zoneWidth, height: zoneHeight } = zoneSize(protocols.length);
  const clientX = originX;
  const gatewayX = clientX + zoneWidth + zoneGap;
  const providerX = gatewayX + gatewayWidth + zoneGap;
  const protocolLocalY = (index: number) =>
    zonePaddingY + index * rowGap + rowGap / 2 - protocolNodeHalfHeight;

  const clientGroup: Node<ProtocolFlowNodeData> = {
    id: clientGroupNodeId(),
    type: 'hubGroup',
    position: { x: clientX, y: originY },
    style: { width: zoneWidth, height: zoneHeight },
    data: {
      kind: 'client-group',
      label: 'Client'
    },
    draggable: false,
    connectable: false,
    selectable: false,
    zIndex: 0
  };

  const ingressNodes: Node<ProtocolFlowNodeData>[] = protocols.map((protocol, index) => ({
    id: ingressNodeId(protocol),
    type: 'protocol',
    parentId: clientGroupNodeId(),
    extent: 'parent',
    position: {
      x: zonePaddingX,
      y: protocolLocalY(index)
    },
    style: { width: protocolNodeWidth },
    data: {
      kind: 'ingress',
      protocol,
      label: protocolRouteProtocolLabel(protocol)
    },
    draggable: false,
    connectable: true,
    selectable: false,
    zIndex: 1
  }));

  // Gateway is semantic decoration only — not a connection endpoint.
  const gatewayNode: Node<ProtocolFlowNodeData> = {
    id: gatewayNodeId(),
    type: 'hubColumn',
    position: { x: gatewayX, y: originY },
    style: { width: gatewayWidth, height: zoneHeight },
    data: {
      kind: 'gateway',
      label: '网关',
      modules: GATEWAY_FLOW_MODULES,
      protocols
    },
    draggable: false,
    connectable: false,
    selectable: false,
    zIndex: 0
  };

  const providerGroup: Node<ProtocolFlowNodeData> = {
    id: providerGroupNodeId(),
    type: 'hubGroup',
    position: { x: providerX, y: originY },
    style: { width: zoneWidth, height: zoneHeight },
    data: {
      kind: 'provider-group',
      label: providerLabel,
      providerLabel
    },
    draggable: false,
    connectable: false,
    selectable: false,
    zIndex: 0
  };

  const upstreamNodes: Node<ProtocolFlowNodeData>[] = protocols.map((protocol, index) => ({
    id: upstreamNodeId(protocol),
    type: 'protocol',
    parentId: providerGroupNodeId(),
    extent: 'parent',
    position: {
      x: zonePaddingX,
      y: protocolLocalY(index)
    },
    style: { width: protocolNodeWidth },
    data: {
      kind: 'upstream',
      protocol,
      label: protocolRouteProtocolLabel(protocol)
    },
    draggable: false,
    connectable: true,
    selectable: false,
    zIndex: 1
  }));

  return [clientGroup, ...ingressNodes, gatewayNode, providerGroup, ...upstreamNodes];
}

function buildOpenRouteEdge(
  ingress: string,
  upstream: string,
  strategy: ProtocolRouteStrategy,
  options: {
    emphasized: boolean;
    verifyStatus: ProtocolFlowVerifyStatus;
    verifyMessage?: string;
    verifyCode?: string;
    showVerifyBubble?: boolean;
  }
): Edge<ProtocolFlowEdgeData> {
  const verifying = options.verifyStatus === 'verifying';
  return {
    id: flowPathEdgeId(ingress, upstream, 'open-route'),
    source: ingressNodeId(ingress),
    target: upstreamNodeId(upstream),
    type: 'strategy',
    animated: verifying,
    selectable: true,
    zIndex: 2,
    data: {
      ingressProtocol: ingress,
      upstreamProtocol: upstream,
      strategy,
      hop: 'open-route',
      showLabel: true,
      emphasized: options.emphasized,
      verifyStatus: options.verifyStatus,
      verifyMessage: options.verifyMessage,
      verifyCode: options.verifyCode,
      showVerifyBubble: options.showVerifyBubble
    },
    label: protocolRouteStrategyLabel(strategy),
    className: [
      'protocol-route-flow__edge',
      `protocol-route-flow__edge--${strategy}`,
      'protocol-route-flow__edge--open-route',
      options.emphasized ? 'protocol-route-flow__edge--emphasized' : '',
      options.verifyStatus !== 'idle'
        ? `protocol-route-flow__edge--verify-${options.verifyStatus}`
        : '',
      verifying ? 'protocol-route-flow__edge--flowing' : ''
    ]
      .filter(Boolean)
      .join(' ')
  };
}

function buildRejectMarkerEdge(
  ingress: string,
  upstream: string,
  options: {
    emphasized: boolean;
    verifyStatus: ProtocolFlowVerifyStatus;
    verifyMessage?: string;
    verifyCode?: string;
    showVerifyBubble?: boolean;
  }
): Edge<ProtocolFlowEdgeData> {
  return {
    id: flowPathEdgeId(ingress, upstream, 'reject-direct'),
    source: ingressNodeId(ingress),
    target: upstreamNodeId(upstream),
    type: 'strategy',
    animated: false,
    selectable: true,
    zIndex: 2,
    data: {
      ingressProtocol: ingress,
      upstreamProtocol: upstream,
      strategy: 'reject',
      hop: 'reject-direct',
      showLabel: true,
      emphasized: options.emphasized,
      verifyStatus: options.verifyStatus,
      verifyMessage: options.verifyMessage,
      verifyCode: options.verifyCode,
      showVerifyBubble: options.showVerifyBubble
    },
    label: protocolRouteStrategyLabel('reject'),
    className: [
      'protocol-route-flow__edge',
      'protocol-route-flow__edge--reject',
      'protocol-route-flow__edge--reject-direct',
      options.emphasized ? 'protocol-route-flow__edge--emphasized' : '',
      options.verifyStatus !== 'idle'
        ? `protocol-route-flow__edge--verify-${options.verifyStatus}`
        : ''
    ]
      .filter(Boolean)
      .join(' ')
  };
}

export function buildProtocolRouteFlowEdges(options: {
  edges: ProtocolRouteEdge[];
  highlightIngress?: string;
  highlightUpstream?: string;
  selectedIngress?: string;
  selectedUpstream?: string;
  verifyByKey?: Map<
    string,
    {
      status: ProtocolFlowVerifyStatus;
      message?: string;
      code?: string;
      showBubble?: boolean;
    }
  >;
}): Edge<ProtocolFlowEdgeData>[] {
  const {
    edges,
    highlightIngress,
    highlightUpstream,
    selectedIngress,
    selectedUpstream,
    verifyByKey
  } = options;

  return edges.flatMap((edge) => {
    const ingress = normalizeProtocolRouteProtocol(edge.ingressProtocol) ?? edge.ingressProtocol;
    const upstream = normalizeProtocolRouteProtocol(edge.upstreamProtocol) ?? edge.upstreamProtocol;
    const emphasized =
      (highlightIngress === ingress && highlightUpstream === upstream) ||
      (selectedIngress === ingress && selectedUpstream === upstream);
    const verify = verifyByKey?.get(`${ingress}\0${upstream}`);
    const common = {
      emphasized,
      verifyStatus: verify?.status ?? ('idle' as ProtocolFlowVerifyStatus),
      verifyMessage: verify?.message,
      verifyCode: verify?.code,
      showVerifyBubble: Boolean(verify?.showBubble)
    };
    if (edge.strategy === 'reject') {
      return emphasized ? [buildRejectMarkerEdge(ingress, upstream, common)] : [];
    }
    return [buildOpenRouteEdge(ingress, upstream, edge.strategy, common)];
  });
}

export function resolveProtocolList(protocols?: string[] | null): string[] {
  if (protocols?.length) {
    return protocols.map((protocol) => normalizeProtocolRouteProtocol(protocol) ?? protocol);
  }
  return [...PROTOCOL_ROUTE_PROTOCOLS];
}
