import { Button, Select } from '@keeco/components/basic';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import {
  isValidProtocolRouteEdge,
  normalizeProtocolRouteProtocol,
  openProtocolRouteEdges,
  protocolRouteStrategyLabel,
  type ProtocolRouteProtocol
} from '@keeco/shared/domain';
import type { ProtocolRouteEdge, ProtocolRouteStrategy } from '@keeco/shared/api';
import { useMemo, useState } from 'react';
import './ProtocolRouteTableEditor.css';

export interface ProtocolRouteVerifyRow {
  ingressProtocol: string;
  upstreamProtocol: string;
  status?: string;
  message?: string;
}

export function ProtocolRouteTableEditor({
  edges,
  disabled,
  verification,
  onChange
}: {
  edges: ProtocolRouteEdge[];
  disabled?: boolean;
  verification?: readonly ProtocolRouteVerifyRow[] | null;
  onChange: (edges: ProtocolRouteEdge[]) => void;
}) {
  useInterfaceLanguage();
  const protocols = useMemo(() => protocolsIn(edges), [edges]);
  const openEdges = openProtocolRouteEdges(edges);
  const rejectedCount = edges.length - openEdges.length;
  const [showRejected, setShowRejected] = useState(false);
  const [ingress, setIngress] = useState<string | undefined>(protocols[0]);
  const [upstream, setUpstream] = useState<string | undefined>(protocols[0]);
  const [strategy, setStrategy] = useState<ProtocolRouteStrategy | undefined>('native');
  const [formError, setFormError] = useState('');

  const strategies = validOpenStrategies(ingress, upstream);
  const selectedStrategy = strategies.includes(strategy as ProtocolRouteStrategy)
    ? strategy
    : strategies[0];
  const visibleEdges = showRejected ? edges : openEdges;

  const applyStrategy = (nextStrategy: ProtocolRouteStrategy) => {
    const pair = normalizedPair(ingress, upstream);
    if (!pair || !isValidProtocolRouteEdge({ ...pair, strategy: nextStrategy })) {
      setFormError(interfaceCopy('该协议组合不能使用此策略'));
      return;
    }
    setFormError('');
    onChange(
      edges.map((edge) => {
        const current = normalizedPair(edge.ingressProtocol, edge.upstreamProtocol);
        return current &&
          current.ingressProtocol === pair.ingressProtocol &&
          current.upstreamProtocol === pair.upstreamProtocol
          ? { ...pair, strategy: nextStrategy }
          : edge;
      })
    );
  };

  const loadEdge = (edge: ProtocolRouteEdge) => {
    const pair = normalizedPair(edge.ingressProtocol, edge.upstreamProtocol);
    if (!pair) return;
    setIngress(pair.ingressProtocol);
    setUpstream(pair.upstreamProtocol);
    const nextStrategies = validOpenStrategies(pair.ingressProtocol, pair.upstreamProtocol);
    setStrategy(
      edge.strategy !== 'reject' && nextStrategies.includes(edge.strategy)
        ? edge.strategy
        : nextStrategies[0]
    );
    setFormError('');
  };

  return (
    <div className="protocol-route-editor">
      <div className="protocol-route-editor-add">
        <Select
          aria-label={interfaceCopy('入口协议')}
          value={ingress}
          disabled={disabled || protocols.length === 0}
          options={protocols.map((protocol) => ({
            value: protocol,
            label: `${interfaceCopy('入口')}：${protocol}`
          }))}
          onChange={(value) => {
            setIngress(value);
            setFormError('');
          }}
        />
        <Select
          aria-label={interfaceCopy('上游协议')}
          value={upstream}
          disabled={disabled || protocols.length === 0}
          options={protocols.map((protocol) => ({
            value: protocol,
            label: `${interfaceCopy('上游')}：${protocol}`
          }))}
          onChange={(value) => {
            setUpstream(value);
            setFormError('');
          }}
        />
        <Select
          aria-label={interfaceCopy('策略')}
          value={selectedStrategy}
          disabled={disabled || strategies.length === 0}
          options={strategies.map((value) => ({
            value,
            label: protocolRouteStrategyLabel(value)
          }))}
          onChange={(value) => {
            setStrategy(value);
            setFormError('');
          }}
        />
        <Button
          disabled={disabled || !selectedStrategy}
          onClick={() => selectedStrategy && applyStrategy(selectedStrategy)}
        >
          {interfaceCopy('添加路由')}
        </Button>
      </div>
      {formError ? <p className="protocol-route-editor-error">{formError}</p> : null}

      <div className="protocol-route-table" role="table" aria-label={interfaceCopy('协议路由')}>
        <div className="protocol-route-row protocol-route-head" role="row">
          <span role="columnheader">{interfaceCopy('入口协议')}</span>
          <span role="columnheader">{interfaceCopy('上游协议')}</span>
          <span role="columnheader">{interfaceCopy('策略')}</span>
          <span role="columnheader">{interfaceCopy('验证')}</span>
          <span role="columnheader">{interfaceCopy('操作')}</span>
        </div>
        {visibleEdges.map((edge) => (
          <ProtocolRouteRow
            key={edgeKey(edge)}
            edge={edge}
            disabled={disabled}
            verification={verificationLabel(edge, verification)}
            onEdit={() => loadEdge(edge)}
            onReject={() => applyLoadedReject(edges, edge, onChange)}
          />
        ))}
      </div>

      <div className="protocol-route-cards">
        {visibleEdges.map((edge) => (
          <article key={edgeKey(edge)} className="protocol-route-card">
            <p>
              <span>{interfaceCopy('入口协议')}</span>
              <strong>{edgeLabel(edge.ingressProtocol)}</strong>
            </p>
            <p>
              <span>{interfaceCopy('上游协议')}</span>
              <strong>{edgeLabel(edge.upstreamProtocol)}</strong>
            </p>
            <p>
              <span>{interfaceCopy('策略')}</span>
              <strong>{protocolRouteStrategyLabel(edge.strategy)}</strong>
            </p>
            <p>
              <span>{interfaceCopy('验证')}</span>
              <strong>{verificationLabel(edge, verification)}</strong>
            </p>
            <div className="protocol-route-actions">
              <Button type="text" disabled={disabled} onClick={() => loadEdge(edge)}>
                {interfaceCopy('修改')}
              </Button>
              {edge.strategy !== 'reject' ? (
                <Button
                  type="text"
                  disabled={disabled}
                  onClick={() => applyLoadedReject(edges, edge, onChange)}
                >
                  {interfaceCopy('拒绝')}
                </Button>
              ) : null}
            </div>
          </article>
        ))}
      </div>

      <div className="protocol-route-summary">
        <p>
          {interfaceCopy('{{open}} 条开放路由 · 其余 {{rejected}} 组协议组合拒绝', {
            open: openEdges.length,
            rejected: rejectedCount
          })}
        </p>
        <Button type="text" onClick={() => setShowRejected((current) => !current)}>
          {showRejected ? interfaceCopy('只看开放路由') : interfaceCopy('查看全部协议组合')}
        </Button>
      </div>
    </div>
  );
}

function ProtocolRouteRow({
  edge,
  disabled,
  verification,
  onEdit,
  onReject
}: {
  edge: ProtocolRouteEdge;
  disabled?: boolean;
  verification: string;
  onEdit: () => void;
  onReject: () => void;
}) {
  useInterfaceLanguage();
  return (
    <div className="protocol-route-row" role="row">
      <span role="cell">{edgeLabel(edge.ingressProtocol)}</span>
      <span role="cell">{edgeLabel(edge.upstreamProtocol)}</span>
      <span role="cell">{protocolRouteStrategyLabel(edge.strategy)}</span>
      <span role="cell">{verification}</span>
      <span className="protocol-route-actions" role="cell">
        <Button type="text" disabled={disabled} onClick={onEdit}>
          {interfaceCopy('修改')}
        </Button>
        {edge.strategy !== 'reject' ? (
          <Button type="text" disabled={disabled} onClick={onReject}>
            {interfaceCopy('拒绝')}
          </Button>
        ) : null}
      </span>
    </div>
  );
}

function protocolsIn(edges: ProtocolRouteEdge[]): ProtocolRouteProtocol[] {
  const found = new Set<ProtocolRouteProtocol>();
  for (const edge of edges) {
    const ingress = normalizeProtocolRouteProtocol(edge.ingressProtocol);
    const upstream = normalizeProtocolRouteProtocol(edge.upstreamProtocol);
    if (ingress) found.add(ingress);
    if (upstream) found.add(upstream);
  }
  return [...found];
}

function normalizedPair(ingress?: string, upstream?: string) {
  const ingressProtocol = normalizeProtocolRouteProtocol(ingress);
  const upstreamProtocol = normalizeProtocolRouteProtocol(upstream);
  if (!ingressProtocol || !upstreamProtocol) return null;
  return { ingressProtocol, upstreamProtocol };
}

function validOpenStrategies(ingress?: string, upstream?: string): ProtocolRouteStrategy[] {
  const pair = normalizedPair(ingress, upstream);
  if (!pair) return [];
  return (['native', 'pass'] as const).filter((strategy) =>
    isValidProtocolRouteEdge({ ...pair, strategy })
  );
}

function applyLoadedReject(
  edges: ProtocolRouteEdge[],
  edge: ProtocolRouteEdge,
  onChange: (edges: ProtocolRouteEdge[]) => void
) {
  const pair = normalizedPair(edge.ingressProtocol, edge.upstreamProtocol);
  if (!pair) return;
  onChange(
    edges.map((item) => {
      const current = normalizedPair(item.ingressProtocol, item.upstreamProtocol);
      return current &&
        current.ingressProtocol === pair.ingressProtocol &&
        current.upstreamProtocol === pair.upstreamProtocol
        ? { ...pair, strategy: 'reject' }
        : item;
    })
  );
}

function edgeKey(edge: ProtocolRouteEdge) {
  return `${edge.ingressProtocol}\0${edge.upstreamProtocol}`;
}

function edgeLabel(protocol: string) {
  return normalizeProtocolRouteProtocol(protocol) ?? protocol;
}

function verificationLabel(
  edge: ProtocolRouteEdge,
  verification?: readonly ProtocolRouteVerifyRow[] | null
) {
  const pair = normalizedPair(edge.ingressProtocol, edge.upstreamProtocol);
  const match = verification?.find((item) => {
    const current = normalizedPair(item.ingressProtocol, item.upstreamProtocol);
    return (
      pair &&
      current &&
      current.ingressProtocol === pair.ingressProtocol &&
      current.upstreamProtocol === pair.upstreamProtocol
    );
  });
  if (!match || match.status === 'skipped') return interfaceCopy('未验证');
  if (match.status === 'ok') return interfaceCopy('通过');
  return match.message?.trim() || interfaceCopy('未通过');
}
