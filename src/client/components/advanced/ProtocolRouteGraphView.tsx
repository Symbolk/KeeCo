import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import {
  Background,
  BaseEdge,
  EdgeLabelRenderer,
  Handle,
  Position,
  ReactFlow,
  ReactFlowProvider,
  getSmoothStepPath,
  useReactFlow,
  type Connection,
  type Edge,
  type EdgeProps,
  type Node,
  type NodeProps,
  useEdgesState,
  useNodesState
} from '@xyflow/react';
import {
  App,
  Button,
  Flex,
  Menu,
  Select,
  Space,
  Tag,
  Typography,
  theme,
  type MenuProps
} from '@keeco/components/basic/primitives';
import { Check, Maximize, Minus, OctagonX, Plus, X } from 'lucide-react';
import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent as ReactMouseEvent,
  type RefObject
} from 'react';
import type {
  ProtocolRouteEdge,
  ProtocolRouteGraph,
  ProtocolRouteStrategy
} from '../../shared/api/types';
import {
  PROTOCOL_ROUTE_PROTOCOLS,
  isValidProtocolRouteEdge,
  hasOpenProtocolRoute,
  normalizeProtocolRouteProtocol,
  protocolRouteIngressEndpoint,
  protocolRouteProtocolLabel,
  protocolRouteStrategyLabel,
  protocolRouteSummary,
  protocolRouteUpstreamEndpoint,
  protocolRouteVerifyMarkerLabel
} from '../../shared/domain/protocolRouteGraph';
import {
  buildProtocolRouteFlowEdges,
  buildProtocolRouteFlowNodes,
  defaultOpenStrategy,
  isValidProtocolFlowConnection,
  parseIngressNodeId,
  parseUpstreamNodeId,
  resolveOpenRouteConnection,
  resolveProtocolList,
  type ProtocolFlowEdgeData,
  type ProtocolFlowNodeData,
  type ProtocolFlowVerifyStatus
} from './protocolRouteFlow';
import '@xyflow/react/dist/style.css';
import './ProtocolRouteGraphView.css';

const { Text } = Typography;

type RouteContextMenuState =
  | {
      type: 'pair';
      clientX: number;
      clientY: number;
      ingress: string;
      upstream: string;
    }
  | {
      type: 'node';
      clientX: number;
      clientY: number;
      side: 'ingress' | 'upstream';
      protocol: string;
    };

type RouteGraphEditActions = {
  openPairMenu: (event: ReactMouseEvent, ingress: string, upstream: string) => void;
  dismissVerification?: (ingress: string, upstream: string) => void;
};

const RouteGraphEditContext = createContext<RouteGraphEditActions | null>(null);

type RouteGraphEndpointBases = {
  gatewayOrigin?: string | null;
  providerBaseUrl?: string | null;
};

const RouteGraphEndpointContext = createContext<RouteGraphEndpointBases | null>(null);

export interface ProtocolRouteEdgeVerifyView {
  ingressProtocol: string;
  upstreamProtocol: string;
  strategy: ProtocolRouteStrategy | string;
  status: ProtocolFlowVerifyStatus;
  code?: string;
  message?: string;
}

export interface ProtocolRouteGraphViewProps {
  mode: 'edit' | 'readonly' | 'highlight';
  graph: ProtocolRouteGraph;
  /** Model provider display name; replaces the hub node label「供应商」. */
  providerName?: string | null;
  /** Provider API base URL; used to render full upstream verify URLs. */
  providerBaseUrl?: string | null;
  /** Platform origin for full gateway verify URLs; defaults to window.location.origin. */
  gatewayOrigin?: string | null;
  highlight?: { ingressProtocol: string; upstreamProtocol: string; strategy?: string };
  onChange?: (edges: ProtocolRouteEdge[]) => void;
  disabled?: boolean;
  verification?: ProtocolRouteEdgeVerifyView[] | null;
  verifying?: boolean;
  /**
   * When set, verifying / result bubbles and flow animation only apply to these pairs.
   * Pass [] after dismiss to hide all bubbles. Omit / null to show every verification item.
   */
  verificationFocus?: Array<{ ingressProtocol: string; upstreamProtocol: string }> | null;
  /** Dismiss a verify bubble on an open route. */
  onDismissVerification?: (ingressProtocol: string, upstreamProtocol: string) => void;
}

const STRATEGY_OPTIONS: Array<{ label: string; value: ProtocolRouteStrategy }> = [
  {
    get label() {
      return interfaceCopy('原生');
    },
    value: 'native'
  },
  {
    get label() {
      return interfaceCopy('通路');
    },
    value: 'pass'
  },
  {
    get label() {
      return interfaceCopy('拒绝');
    },
    value: 'reject'
  }
];

function edgeKey(ingress: string, upstream: string) {
  return `${ingress}\0${upstream}`;
}

function buildPairStrategyMenuItems(options: {
  ingress: string;
  upstream: string;
  current?: ProtocolRouteStrategy;
}): MenuProps['items'] {
  const { ingress, upstream, current } = options;
  return STRATEGY_OPTIONS.map((option) => {
    const valid = isValidProtocolRouteEdge({
      ingressProtocol: ingress,
      upstreamProtocol: upstream,
      strategy: option.value
    });
    return {
      key: option.value,
      label: option.label,
      disabled: !valid,
      extra:
        current === option.value ? (
          <Check size={14} aria-hidden className="keeco-menu-check" />
        ) : undefined
    };
  });
}

function ProtocolNode({ data }: NodeProps<Node<ProtocolFlowNodeData>>) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  return (
    <div
      className={`protocol-route-flow__node protocol-route-flow__node--${data.kind}`}
      data-kind={data.kind}
    >
      {data.kind === 'ingress' ? <Handle type="source" position={Position.Right} id="out" /> : null}
      {data.kind === 'upstream' ? <Handle type="target" position={Position.Left} id="in" /> : null}
      <span>{data.label}</span>
    </div>
  );
}

function HubGroupNode({ data }: NodeProps<Node<ProtocolFlowNodeData>>) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  return (
    <div
      className={`protocol-route-flow__hub-group protocol-route-flow__hub-group--${data.kind}`}
      data-kind={data.kind}
    >
      <div className="protocol-route-flow__hub-group-title">{data.label}</div>
    </div>
  );
}

function HubColumnNode({ data }: NodeProps<Node<ProtocolFlowNodeData>>) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  if (data.kind === 'gateway') {
    const modules = data.modules ?? [];
    return (
      <div className="protocol-route-flow__gateway" data-kind="gateway">
        <div className="protocol-route-flow__gateway-title">{data.label}</div>
        <div
          className="protocol-route-flow__gateway-modules"
          aria-label={interfaceCopy('网关内部模块')}
        >
          {modules.map((module, index) => (
            <div key={module} className="protocol-route-flow__gateway-step">
              {index > 0 ? (
                <span className="protocol-route-flow__gateway-connector" aria-hidden />
              ) : null}
              <span className="protocol-route-flow__gateway-module">{module}</span>
            </div>
          ))}
        </div>
      </div>
    );
  }
  return (
    <div
      className={`protocol-route-flow__hub-column protocol-route-flow__hub-column--${data.kind}`}
      data-kind={data.kind}
    >
      <span className="protocol-route-flow__hub-column-label">{data.label}</span>
    </div>
  );
}

type ProtocolRouteArrowTone = 'native' | 'pass' | 'ok' | 'failed';

function resolveEdgeStroke(options: {
  strategy: ProtocolRouteStrategy;
  verifyStatus: ProtocolFlowVerifyStatus;
  isReject: boolean;
}): { stroke: string; arrowTone: ProtocolRouteArrowTone } {
  const { strategy, verifyStatus, isReject } = options;
  if (verifyStatus === 'failed' || isReject) {
    return { stroke: '#ff4d4f', arrowTone: 'failed' };
  }
  // Keep strategy color after verify succeeds — pass stays blue, native stays green.
  if (strategy === 'native') {
    return { stroke: '#52c41a', arrowTone: verifyStatus === 'ok' ? 'ok' : 'native' };
  }
  if (strategy === 'pass' || verifyStatus === 'verifying') {
    return { stroke: '#7c3aed', arrowTone: 'pass' };
  }
  return { stroke: '#7c3aed', arrowTone: 'pass' };
}

function protocolRouteArrowMarkerId(tone: ProtocolRouteArrowTone) {
  return `protocol-route-arrow-${tone}`;
}

/** Slim chevron markers — lighter than default filled ArrowClosed. */
function ProtocolRouteArrowMarkers() {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const tones: Array<{ tone: ProtocolRouteArrowTone; color: string }> = [
    { tone: 'native', color: '#52c41a' },
    { tone: 'pass', color: '#7c3aed' },
    { tone: 'ok', color: '#52c41a' },
    { tone: 'failed', color: '#ff4d4f' }
  ];
  return (
    <svg className="protocol-route-flow__marker-defs" aria-hidden>
      <defs>
        {tones.map(({ tone, color }) => (
          <marker
            key={tone}
            id={protocolRouteArrowMarkerId(tone)}
            viewBox="0 0 14 14"
            refX="11"
            refY="7"
            markerWidth="11"
            markerHeight="11"
            orient="auto"
            markerUnits="userSpaceOnUse"
          >
            {/* Open chevron: reads as direction without a heavy triangle. */}
            <path
              d="M3.2 2.4 L10.5 7 L3.2 11.6"
              fill="none"
              stroke={color}
              strokeWidth="1.75"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </marker>
        ))}
      </defs>
    </svg>
  );
}

function StrategyEdge({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  data,
  style
}: EdgeProps<Edge<ProtocolFlowEdgeData>>) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const strategy = data?.strategy ?? 'reject';
  const verifyStatus = data?.verifyStatus ?? 'idle';
  const showLabel = Boolean(data?.showLabel);
  const isReject = strategy === 'reject' || data?.hop === 'reject-direct';
  const { stroke, arrowTone } = resolveEdgeStroke({ strategy, verifyStatus, isReject });
  const [path, labelX, labelY] = getSmoothStepPath({
    sourceX,
    sourceY,
    targetX,
    targetY,
    sourcePosition,
    targetPosition,
    borderRadius: 12,
    offset: 20
  });
  const editActions = useContext(RouteGraphEditContext);
  const endpointBases = useContext(RouteGraphEndpointContext);
  const ingress = data?.ingressProtocol;
  const upstream = data?.upstreamProtocol;
  const showVerifyBubble =
    !isReject &&
    Boolean(data?.showVerifyBubble) &&
    (verifyStatus === 'verifying' || verifyStatus === 'ok' || verifyStatus === 'failed');
  const showDenyMarker = !isReject && verifyStatus === 'failed' && !showVerifyBubble;
  const ingressPath = protocolRouteIngressEndpoint(ingress, {
    origin: endpointBases?.gatewayOrigin
  });
  const upstreamPath = protocolRouteUpstreamEndpoint(upstream, {
    baseUrl: endpointBases?.providerBaseUrl
  });

  return (
    <>
      <BaseEdge
        id={id}
        path={path}
        markerEnd={isReject ? undefined : `url(#${protocolRouteArrowMarkerId(arrowTone)})`}
        style={{ ...style, stroke }}
        interactionWidth={24}
        className={[
          'protocol-route-flow__edge-path',
          `protocol-route-flow__edge-path--${strategy}`,
          isReject ? 'protocol-route-flow__edge-path--reject-direct' : '',
          data?.emphasized ? 'protocol-route-flow__edge-path--emphasized' : '',
          verifyStatus !== 'idle' ? `protocol-route-flow__edge-path--verify-${verifyStatus}` : ''
        ]
          .filter(Boolean)
          .join(' ')}
      />
      {showLabel ? (
        <EdgeLabelRenderer>
          <div
            className={[
              'protocol-route-flow__edge-label',
              isReject ? 'protocol-route-flow__edge-label--reject' : '',
              showDenyMarker ? 'protocol-route-flow__edge-label--deny' : '',
              data?.emphasized ? 'protocol-route-flow__edge-label--emphasized' : '',
              verifyStatus !== 'idle'
                ? `protocol-route-flow__edge-label--verify-${verifyStatus}`
                : '',
              showVerifyBubble ? 'protocol-route-flow__edge-label--bubble' : ''
            ]
              .filter(Boolean)
              .join(' ')}
            style={{ transform: `translate(-50%, -50%) translate(${labelX}px,${labelY}px)` }}
            title={
              showVerifyBubble
                ? undefined
                : data?.verifyMessage ||
                  (isReject
                    ? `${protocolRouteProtocolLabel(ingress ?? '')} → ${protocolRouteProtocolLabel(upstream ?? '')} 已拒绝`
                    : showDenyMarker
                      ? data?.verifyMessage ||
                        `${protocolRouteProtocolLabel(ingress ?? '')} → ${protocolRouteProtocolLabel(upstream ?? '')} 验证未通过`
                      : '右键调整策略')
            }
            aria-label={
              isReject
                ? interfaceCopy('{{v0}} 到 {{v1}}，策略 拒绝', {
                    v0: protocolRouteProtocolLabel(ingress ?? ''),
                    v1: protocolRouteProtocolLabel(upstream ?? '')
                  })
                : showDenyMarker
                  ? interfaceCopy('{{v0}} 到 {{v1}}，{{v2}}', {
                      v0: protocolRouteProtocolLabel(ingress ?? ''),
                      v1: protocolRouteProtocolLabel(upstream ?? ''),
                      v2: protocolRouteVerifyMarkerLabel('deny')
                    })
                  : showVerifyBubble
                    ? interfaceCopy('{{v0}} 到 {{v1}}，{{v2}}，验证 {{v3}}', {
                        v0: protocolRouteProtocolLabel(ingress ?? ''),
                        v1: protocolRouteProtocolLabel(upstream ?? ''),
                        v2: protocolRouteStrategyLabel(strategy),
                        v3: verifyStatus
                      })
                    : undefined
            }
            onContextMenu={(event) => {
              if (!editActions || !ingress || !upstream) return;
              event.preventDefault();
              event.stopPropagation();
              editActions.openPairMenu(event, ingress, upstream);
            }}
          >
            {isReject ? (
              <span className="protocol-route-flow__route-label protocol-route-flow__route-label--reject">
                {protocolRouteStrategyLabel('reject')}
              </span>
            ) : showDenyMarker ? (
              <span className="protocol-route-flow__deny" role="img" aria-hidden>
                <OctagonX size={16} strokeWidth={2.5} />
                <span className="protocol-route-flow__deny-text">
                  {protocolRouteVerifyMarkerLabel('deny')}
                </span>
              </span>
            ) : showVerifyBubble ? (
              <div
                className={`protocol-route-flow__bubble protocol-route-flow__bubble--${verifyStatus} nodrag nopan`}
                onPointerDown={(event) => event.stopPropagation()}
                onMouseDown={(event) => event.stopPropagation()}
                onClick={(event) => event.stopPropagation()}
              >
                <div className="protocol-route-flow__bubble-title">
                  <span>
                    {verifyStatus === 'failed'
                      ? protocolRouteVerifyMarkerLabel('deny')
                      : protocolRouteStrategyLabel(strategy)}
                  </span>
                  <span className="protocol-route-flow__bubble-title-actions">
                    <span className="protocol-route-flow__bubble-status">
                      {verifyStatus === 'verifying'
                        ? interfaceCopy('验证中')
                        : verifyStatus === 'ok'
                          ? interfaceCopy('通道就绪')
                          : interfaceCopy('验证未通过')}
                    </span>
                    {editActions?.dismissVerification && ingress && upstream ? (
                      <button
                        type="button"
                        className="protocol-route-flow__bubble-close nodrag nopan"
                        aria-label={interfaceCopy('关闭验证提示')}
                        onPointerDown={(event) => {
                          // stopPropagation only — preventDefault here would suppress click.
                          event.stopPropagation();
                        }}
                        onMouseDown={(event) => {
                          event.stopPropagation();
                        }}
                        onClick={(event) => {
                          event.stopPropagation();
                          editActions.dismissVerification?.(ingress, upstream);
                        }}
                      >
                        <X size={12} aria-hidden />
                      </button>
                    ) : null}
                  </span>
                </div>
                {verifyStatus === 'verifying' ? (
                  <div className="protocol-route-flow__bubble-flow" aria-hidden>
                    <span />
                    <span />
                    <span />
                  </div>
                ) : (
                  <>
                    {data?.verifyMessage ? (
                      <div className="protocol-route-flow__bubble-message">
                        {data.verifyMessage}
                      </div>
                    ) : null}
                    {data?.verifyCode ? (
                      <div className="protocol-route-flow__bubble-code">{data.verifyCode}</div>
                    ) : null}
                    {ingressPath ? (
                      <div className="protocol-route-flow__bubble-path">
                        <span>{interfaceCopy('网关')}</span>
                        <code>{ingressPath}</code>
                      </div>
                    ) : null}
                    {upstreamPath ? (
                      <div className="protocol-route-flow__bubble-path">
                        <span>{interfaceCopy('上游')}</span>
                        <code>{upstreamPath}</code>
                      </div>
                    ) : null}
                  </>
                )}
              </div>
            ) : (
              <span
                className={`protocol-route-flow__route-label protocol-route-flow__route-label--${strategy}`}
              >
                {protocolRouteStrategyLabel(strategy)}
              </span>
            )}
          </div>
        </EdgeLabelRenderer>
      ) : null}
    </>
  );
}

const FIT_VIEW_OPTIONS = { padding: 0.12, duration: 0 } as const;

/** Refit after Drawer/tab mount when the canvas finally has a real size. */
function ProtocolRouteFlowFitView({
  containerRef,
  layoutKey
}: {
  containerRef: RefObject<HTMLElement | null>;
  layoutKey: string;
}) {
  const { fitView } = useReactFlow();

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    let timer: number | undefined;
    const scheduleFit = () => {
      if (timer !== undefined) window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        const { width, height } = container.getBoundingClientRect();
        if (width < 64 || height < 64) return;
        fitView(FIT_VIEW_OPTIONS);
      }, 80);
    };

    scheduleFit();
    if (typeof ResizeObserver === 'undefined') {
      return () => {
        if (timer !== undefined) window.clearTimeout(timer);
      };
    }
    const observer = new ResizeObserver(scheduleFit);
    observer.observe(container);
    return () => {
      if (timer !== undefined) window.clearTimeout(timer);
      observer.disconnect();
    };
  }, [containerRef, fitView, layoutKey]);

  return null;
}

const nodeTypes = { protocol: ProtocolNode, hubGroup: HubGroupNode, hubColumn: HubColumnNode };
const edgeTypes = { strategy: StrategyEdge };

function ProtocolRouteGraphCanvas(props: ProtocolRouteGraphViewProps) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const {
    mode,
    graph,
    providerName,
    providerBaseUrl,
    gatewayOrigin,
    highlight,
    onChange,
    disabled = false,
    verification,
    verifying = false,
    verificationFocus = null,
    onDismissVerification
  } = props;
  const { token } = theme.useToken();
  const { message } = App.useApp();
  const [activeEdge, setActiveEdge] = useState<{ ingress: string; upstream: string } | null>(null);
  const [contextMenu, setContextMenu] = useState<RouteContextMenuState | null>(null);
  const canEdit = mode === 'edit' && !disabled;
  const { zoomIn, zoomOut, fitView } = useReactFlow();
  const [routeIngress, setRouteIngress] = useState<string>();
  const [routeUpstream, setRouteUpstream] = useState<string>();
  const [routeStrategy, setRouteStrategy] = useState<ProtocolRouteStrategy>();
  const selectedRouteStrategy =
    routeStrategy ?? defaultOpenStrategy(routeIngress ?? '', routeUpstream ?? '');
  const selectedRouteValid = Boolean(
    routeIngress &&
    routeUpstream &&
    isValidProtocolRouteEdge({
      ingressProtocol: routeIngress,
      upstreamProtocol: routeUpstream,
      strategy: selectedRouteStrategy
    })
  );
  const endpointBases = useMemo<RouteGraphEndpointBases>(
    () => ({ gatewayOrigin, providerBaseUrl }),
    [gatewayOrigin, providerBaseUrl]
  );
  const focusKeys = useMemo(() => {
    // null/undefined = unconstrained (show every verification item).
    // [] = explicitly show none (e.g. user dismissed all bubbles).
    if (verificationFocus == null) return null;
    const keys = new Set<string>();
    for (const item of verificationFocus) {
      const ingress = normalizeProtocolRouteProtocol(item.ingressProtocol) ?? item.ingressProtocol;
      const upstream =
        normalizeProtocolRouteProtocol(item.upstreamProtocol) ?? item.upstreamProtocol;
      if (ingress && upstream) keys.add(edgeKey(ingress, upstream));
    }
    return keys;
  }, [verificationFocus]);

  const protocols = useMemo(() => resolveProtocolList(graph.protocols), [graph.protocols]);
  const normalizedEdges = useMemo(
    () =>
      graph.edges.map((edge) => ({
        ...edge,
        ingressProtocol:
          normalizeProtocolRouteProtocol(edge.ingressProtocol) ?? edge.ingressProtocol,
        upstreamProtocol:
          normalizeProtocolRouteProtocol(edge.upstreamProtocol) ?? edge.upstreamProtocol
      })),
    [graph.edges]
  );
  const edgeByKey = useMemo(() => {
    const map = new Map<string, ProtocolRouteEdge>();
    for (const edge of normalizedEdges) {
      map.set(edgeKey(edge.ingressProtocol, edge.upstreamProtocol), edge);
    }
    return map;
  }, [normalizedEdges]);

  const highlightIngress = normalizeProtocolRouteProtocol(highlight?.ingressProtocol);
  const highlightUpstream = normalizeProtocolRouteProtocol(highlight?.upstreamProtocol);
  const highlightStrategy = (['native', 'pass', 'reject'] as const).includes(
    highlight?.strategy as ProtocolRouteStrategy
  )
    ? (highlight?.strategy as ProtocolRouteStrategy)
    : undefined;

  const verifyByKey = useMemo(() => {
    const map = new Map<
      string,
      {
        status: ProtocolFlowVerifyStatus;
        message?: string;
        code?: string;
        showBubble?: boolean;
      }
    >();
    const inFocus = (ingress: string, upstream: string) =>
      focusKeys === null || focusKeys.has(edgeKey(ingress, upstream));

    if (verifying) {
      for (const edge of normalizedEdges) {
        if (edge.strategy === 'reject') continue;
        if (!inFocus(edge.ingressProtocol, edge.upstreamProtocol)) continue;
        map.set(edgeKey(edge.ingressProtocol, edge.upstreamProtocol), {
          status: 'verifying',
          showBubble: true
        });
      }
      return map;
    }
    for (const item of verification ?? []) {
      const ingress = normalizeProtocolRouteProtocol(item.ingressProtocol) ?? item.ingressProtocol;
      const upstream =
        normalizeProtocolRouteProtocol(item.upstreamProtocol) ?? item.upstreamProtocol;
      if (!ingress || !upstream || item.status === 'skipped') continue;
      // Keep edge verify coloring for all results; only focus controls the bubble.
      map.set(edgeKey(ingress, upstream), {
        status: item.status,
        message: item.message,
        code: item.code,
        showBubble: inFocus(ingress, upstream)
      });
    }
    return map;
  }, [focusKeys, normalizedEdges, verification, verifying]);

  const initialNodes = useMemo(
    () => buildProtocolRouteFlowNodes(protocols, { providerName }),
    [protocols, providerName]
  );
  const initialEdges = useMemo(
    () =>
      buildProtocolRouteFlowEdges({
        edges: normalizedEdges,
        highlightIngress,
        highlightUpstream,
        selectedIngress: activeEdge?.ingress,
        selectedUpstream: activeEdge?.upstream,
        verifyByKey
      }),
    [
      activeEdge?.ingress,
      activeEdge?.upstream,
      highlightIngress,
      highlightUpstream,
      normalizedEdges,
      verifyByKey
    ]
  );

  const [nodes, setNodes, onNodesChange] = useNodesState(initialNodes);
  const [edges, setEdges, onEdgesChange] = useEdgesState(initialEdges);

  useEffect(() => {
    setNodes(initialNodes);
  }, [initialNodes, setNodes]);

  useEffect(() => {
    setEdges(initialEdges);
  }, [initialEdges, setEdges]);

  const closeContextMenu = () => setContextMenu(null);

  const editActions = useMemo<RouteGraphEditActions>(
    () => ({
      openPairMenu: (event, ingress, upstream) => {
        if (!canEdit) return;
        event.preventDefault();
        event.stopPropagation();
        setActiveEdge({ ingress, upstream });
        setContextMenu({
          type: 'pair',
          clientX: event.clientX,
          clientY: event.clientY,
          ingress,
          upstream
        });
      },
      dismissVerification: onDismissVerification
        ? (ingress, upstream) => onDismissVerification(ingress, upstream)
        : undefined
    }),
    [canEdit, onDismissVerification]
  );

  useEffect(() => {
    if (!contextMenu) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') closeContextMenu();
    };
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as HTMLElement | null;
      if (
        target?.closest(
          '.protocol-route-graph__context-menu, .ant-menu-submenu-popup, .ant-dropdown'
        )
      ) {
        return;
      }
      closeContextMenu();
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('pointerdown', onPointerDown, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('pointerdown', onPointerDown, true);
    };
  }, [contextMenu]);

  const applyStrategy = (ingress: string, upstream: string, strategy: ProtocolRouteStrategy) => {
    const candidate: ProtocolRouteEdge = {
      ingressProtocol: ingress,
      upstreamProtocol: upstream,
      strategy
    };
    if (!isValidProtocolRouteEdge(candidate)) {
      message.warning('该策略组合无效');
      return;
    }
    const next = normalizedEdges.map((edge) =>
      edge.ingressProtocol === ingress && edge.upstreamProtocol === upstream
        ? { ...edge, strategy }
        : edge
    );
    if (
      !next.some((edge) => edge.ingressProtocol === ingress && edge.upstreamProtocol === upstream)
    ) {
      next.push(candidate);
    }
    onChange?.(next);
    // Rejected routes stay off-canvas; clear selection so the ban marker does not linger.
    setActiveEdge(strategy === 'reject' ? null : { ingress, upstream });
    closeContextMenu();
  };

  const onConnect = (connection: Connection) => {
    if (!canEdit) return;
    if (!isValidProtocolFlowConnection(connection)) {
      message.warning('请从左侧客户端协议直接连到右侧上游协议');
      return;
    }
    const opened = resolveOpenRouteConnection(connection);
    if (!opened) return;
    applyStrategy(
      opened.ingress,
      opened.upstream,
      defaultOpenStrategy(opened.ingress, opened.upstream)
    );
  };

  const onEdgesDelete = (deleted: Edge<ProtocolFlowEdgeData>[]) => {
    if (!canEdit) return;
    let next = normalizedEdges;
    const rejected = new Set<string>();
    for (const edge of deleted) {
      const ingress = edge.data?.ingressProtocol;
      const upstream = edge.data?.upstreamProtocol;
      if (!ingress || !upstream) continue;
      rejected.add(edgeKey(ingress, upstream));
    }
    if (rejected.size === 0) return;
    next = next.map((item) =>
      rejected.has(edgeKey(item.ingressProtocol, item.upstreamProtocol))
        ? { ...item, strategy: 'reject' as const }
        : item
    );
    onChange?.(next);
    setActiveEdge(null);
    closeContextMenu();
  };

  const contextMenuItems = useMemo<MenuProps['items']>(() => {
    if (!contextMenu) return [];
    if (contextMenu.type === 'pair') {
      const current = edgeByKey.get(edgeKey(contextMenu.ingress, contextMenu.upstream))?.strategy;
      return buildPairStrategyMenuItems({
        ingress: contextMenu.ingress,
        upstream: contextMenu.upstream,
        current
      });
    }
    return protocols.map((counterpart) => {
      const ingress = contextMenu.side === 'ingress' ? contextMenu.protocol : counterpart;
      const upstream = contextMenu.side === 'upstream' ? contextMenu.protocol : counterpart;
      const current = edgeByKey.get(edgeKey(ingress, upstream))?.strategy;
      return {
        key: `${ingress}->${upstream}`,
        label: `${contextMenu.side === 'ingress' ? '到' : '从'} ${protocolRouteProtocolLabel(counterpart)}`,
        children: buildPairStrategyMenuItems({ ingress, upstream, current })
      };
    });
  }, [contextMenu, edgeByKey, protocols]);

  const cssVars = {
    '--protocol-route-border': token.colorBorderSecondary,
    '--protocol-route-surface': token.colorFillAlter,
    '--protocol-route-active': token.colorPrimaryBg,
    '--protocol-route-active-border': token.colorPrimaryBorder,
    '--protocol-route-highlight': token.colorWarningBg,
    '--protocol-route-highlight-border': token.colorWarningBorder,
    '--protocol-route-ok': token.colorSuccess,
    '--protocol-route-failed': token.colorError
  } as CSSProperties;

  const highlightSummary =
    mode === 'highlight' && highlightIngress && highlightUpstream
      ? protocolRouteSummary(
          highlightIngress,
          highlightUpstream,
          highlightStrategy ??
            edgeByKey.get(edgeKey(highlightIngress, highlightUpstream))?.strategy ??
            'reject'
        )
      : null;

  const verifyFailed = (verification ?? []).filter((item) => item.status === 'failed');
  const verifyOk = (verification ?? []).filter((item) => item.status === 'ok');
  const noOpenRoutes = !hasOpenProtocolRoute(normalizedEdges);
  const canvasRef = useRef<HTMLDivElement>(null);

  return (
    <div
      className={[
        'protocol-route-graph',
        mode === 'highlight' ? 'protocol-route-graph--highlight' : '',
        noOpenRoutes ? 'protocol-route-graph--no-open-routes' : ''
      ]
        .filter(Boolean)
        .join(' ')}
      style={cssVars}
    >
      {mode !== 'highlight' ? (
        <Flex gap={8} wrap className="protocol-route-graph__legend" align="center">
          <span className="protocol-route-flow__route-label protocol-route-flow__route-label--native">
            {interfaceCopy('原生')}
          </span>
          <span className="protocol-route-flow__route-label protocol-route-flow__route-label--pass">
            {interfaceCopy('通路')}
          </span>
          <span className="protocol-route-flow__route-label protocol-route-flow__route-label--reject">
            {interfaceCopy('拒绝')}
          </span>
          {verification || verifying ? (
            <>
              <Tag color="success">{interfaceCopy('验证通过')}</Tag>
              <Tag color="error">{protocolRouteVerifyMarkerLabel('deny')}</Tag>
            </>
          ) : null}
        </Flex>
      ) : null}

      {highlightSummary ? (
        <div
          className="protocol-route-graph__highlight-banner"
          aria-label={interfaceCopy('当前路由')}
        >
          <Text strong>{highlightSummary}</Text>
        </div>
      ) : null}

      {verification && !verifying ? (
        <div
          className="protocol-route-graph__verify-banner"
          aria-label={interfaceCopy('通路验证结果')}
        >
          <Text>
            {interfaceCopy('验证完成：通过 ')}
            {verifyOk.length}
            {interfaceCopy('，失败 ')}
            {verifyFailed.length}
          </Text>
          {verifyFailed[0]?.message ? (
            <Text type="secondary"> · {verifyFailed[0].message}</Text>
          ) : null}
        </div>
      ) : null}

      {canEdit ? (
        <div
          className="protocol-route-graph__route-editor"
          aria-label={interfaceCopy('配置协议通路')}
        >
          <Select
            aria-label={interfaceCopy('客户端协议')}
            placeholder={interfaceCopy('客户端协议')}
            value={routeIngress}
            onChange={(value) => {
              setRouteIngress(value);
              setRouteStrategy(undefined);
            }}
            options={PROTOCOL_ROUTE_PROTOCOLS.map((value) => ({
              value,
              label: protocolRouteProtocolLabel(value)
            }))}
          />
          <span aria-hidden>→</span>
          <Select
            aria-label={interfaceCopy('上游协议')}
            placeholder={interfaceCopy('上游协议')}
            value={routeUpstream}
            onChange={(value) => {
              setRouteUpstream(value);
              setRouteStrategy(undefined);
            }}
            options={PROTOCOL_ROUTE_PROTOCOLS.map((value) => ({
              value,
              label: protocolRouteProtocolLabel(value)
            }))}
          />
          <Select
            aria-label={interfaceCopy('通路策略')}
            value={selectedRouteStrategy}
            onChange={setRouteStrategy}
            options={STRATEGY_OPTIONS.map((option) => ({
              ...option,
              disabled:
                !routeIngress ||
                !routeUpstream ||
                !isValidProtocolRouteEdge({
                  ingressProtocol: routeIngress,
                  upstreamProtocol: routeUpstream,
                  strategy: option.value
                })
            }))}
          />
          <Button
            type="text"
            disabled={!selectedRouteValid}
            onClick={() => {
              if (routeIngress && routeUpstream) {
                applyStrategy(routeIngress, routeUpstream, selectedRouteStrategy);
              }
            }}
          >
            {interfaceCopy('应用策略')}
          </Button>
        </div>
      ) : null}

      <div
        ref={canvasRef}
        className={[
          'protocol-route-graph__canvas',
          noOpenRoutes ? 'protocol-route-graph__canvas--no-open-routes' : '',
          verifying ? 'protocol-route-graph__canvas--verifying' : ''
        ]
          .filter(Boolean)
          .join(' ')}
        aria-label={interfaceCopy('协议路由流图')}
        data-no-open-routes={noOpenRoutes ? 'true' : 'false'}
        data-verifying={verifying ? 'true' : 'false'}
      >
        <div
          className="protocol-route-graph__viewport-actions"
          aria-label={interfaceCopy('流图视图操作')}
        >
          <Button
            type="text"
            aria-label={interfaceCopy('放大流图')}
            title={interfaceCopy('放大')}
            icon={<Plus size={16} />}
            onClick={() => void zoomIn()}
          />
          <Button
            type="text"
            aria-label={interfaceCopy('缩小流图')}
            title={interfaceCopy('缩小')}
            icon={<Minus size={16} />}
            onClick={() => void zoomOut()}
          />
          <Button
            type="text"
            aria-label={interfaceCopy('适应画布')}
            title={interfaceCopy('适应画布')}
            icon={<Maximize size={16} />}
            onClick={() => void fitView(FIT_VIEW_OPTIONS)}
          />
        </div>
        <RouteGraphEndpointContext.Provider value={endpointBases}>
          <RouteGraphEditContext.Provider value={editActions}>
            <ReactFlow
              nodes={nodes}
              edges={edges}
              onNodesChange={onNodesChange}
              onEdgesChange={onEdgesChange}
              onConnect={onConnect}
              isValidConnection={isValidProtocolFlowConnection}
              onEdgesDelete={onEdgesDelete}
              onPaneClick={closeContextMenu}
              onPaneContextMenu={(event) => {
                event.preventDefault();
                closeContextMenu();
              }}
              onEdgeClick={(_, edge) => {
                if (!canEdit) return;
                const ingress = edge.data?.ingressProtocol;
                const upstream = edge.data?.upstreamProtocol;
                if (ingress && upstream) setActiveEdge({ ingress, upstream });
              }}
              onEdgeContextMenu={(event, edge) => {
                if (!canEdit) return;
                const ingress = edge.data?.ingressProtocol;
                const upstream = edge.data?.upstreamProtocol;
                if (!ingress || !upstream) return;
                editActions.openPairMenu(event, ingress, upstream);
              }}
              onNodeContextMenu={(event, node) => {
                if (!canEdit) return;
                const ingress = parseIngressNodeId(node.id);
                const upstream = parseUpstreamNodeId(node.id);
                if (!ingress && !upstream) return;
                event.preventDefault();
                event.stopPropagation();
                setContextMenu({
                  type: 'node',
                  clientX: event.clientX,
                  clientY: event.clientY,
                  side: ingress ? 'ingress' : 'upstream',
                  protocol: (ingress ?? upstream)!
                });
              }}
              nodeTypes={nodeTypes}
              edgeTypes={edgeTypes}
              nodesDraggable={false}
              nodesConnectable={canEdit}
              elementsSelectable={canEdit}
              edgesReconnectable={false}
              panOnDrag
              panOnScroll={false}
              zoomOnScroll={false}
              zoomOnPinch
              zoomOnDoubleClick={false}
              preventScrolling={false}
              fitView
              fitViewOptions={FIT_VIEW_OPTIONS}
              proOptions={{ hideAttribution: true }}
              deleteKeyCode={canEdit ? ['Backspace', 'Delete'] : null}
            >
              <ProtocolRouteFlowFitView
                containerRef={canvasRef}
                layoutKey={`${protocols.join(',')}:${nodes.length}:${edges.length}`}
              />
              <ProtocolRouteArrowMarkers />
              <Background gap={16} size={1} />
            </ReactFlow>
          </RouteGraphEditContext.Provider>
        </RouteGraphEndpointContext.Provider>
      </div>

      {contextMenu ? (
        <div
          className="protocol-route-graph__context-menu"
          style={{ left: contextMenu.clientX, top: contextMenu.clientY }}
          onContextMenu={(event) => event.preventDefault()}
        >
          {contextMenu.type === 'pair' ? (
            <div className="protocol-route-graph__context-menu-title">
              {protocolRouteProtocolLabel(contextMenu.ingress)} →{' '}
              {protocolRouteProtocolLabel(contextMenu.upstream)}
            </div>
          ) : (
            <div className="protocol-route-graph__context-menu-title">
              {contextMenu.side === 'ingress' ? interfaceCopy('客户端') : interfaceCopy('上游')}{' '}
              {protocolRouteProtocolLabel(contextMenu.protocol)}
            </div>
          )}
          <Menu
            selectable={false}
            mode="vertical"
            triggerSubMenuAction="click"
            items={contextMenuItems}
            getPopupContainer={(node) => node.parentElement ?? document.body}
            onClick={({ key, keyPath }) => {
              if (contextMenu.type === 'pair') {
                applyStrategy(
                  contextMenu.ingress,
                  contextMenu.upstream,
                  key as ProtocolRouteStrategy
                );
                return;
              }
              // Nested: keyPath = [strategy, "ingress->upstream"] (antd leaf-first)
              const pairKey = keyPath[keyPath.length - 1];
              const strategy = keyPath[0] as ProtocolRouteStrategy;
              const separator = '->';
              const splitAt = String(pairKey).indexOf(separator);
              if (splitAt < 0) return;
              const ingress = String(pairKey).slice(0, splitAt);
              const upstream = String(pairKey).slice(splitAt + separator.length);
              if (!ingress || !upstream) return;
              applyStrategy(ingress, upstream, strategy);
            }}
          />
        </div>
      ) : null}

      {canEdit ? (
        <Space size={8} wrap className="protocol-route-graph__hint">
          <Text type="secondary">{interfaceCopy('可拖动画布或放大查看；右键线路调整策略。')}</Text>
        </Space>
      ) : null}
    </div>
  );
}

export function ProtocolRouteGraphView(props: ProtocolRouteGraphViewProps) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  return (
    <ReactFlowProvider>
      <ProtocolRouteGraphCanvas {...props} />
    </ReactFlowProvider>
  );
}

export function protocolRouteGraphEdgesEqual(
  a: ProtocolRouteEdge[],
  b: ProtocolRouteEdge[]
): boolean {
  if (a.length !== b.length) return false;
  const lookup = new Map(
    b.map((edge) => [
      edgeKey(
        normalizeProtocolRouteProtocol(edge.ingressProtocol) ?? edge.ingressProtocol,
        normalizeProtocolRouteProtocol(edge.upstreamProtocol) ?? edge.upstreamProtocol
      ),
      edge.strategy
    ])
  );
  return a.every((edge) => {
    const ingress = normalizeProtocolRouteProtocol(edge.ingressProtocol) ?? edge.ingressProtocol;
    const upstream = normalizeProtocolRouteProtocol(edge.upstreamProtocol) ?? edge.upstreamProtocol;
    return lookup.get(edgeKey(ingress, upstream)) === edge.strategy;
  });
}
