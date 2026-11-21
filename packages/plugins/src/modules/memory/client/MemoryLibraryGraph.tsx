import { useId, useState, type CSSProperties } from 'react';
import { ArrowRight, CornerDownLeft, Network } from 'lucide-react';
import { Button, ContentState, ListItemButton, theme } from '@keeco/components/basic';
import { interfaceCopy as copy } from '@keeco/shared/interfaceCopy';
import type { LibraryContent } from '../library-content';

type Overview = Extract<LibraryContent, { view: 'graph' }>;
type Neighborhood = Extract<LibraryContent, { view: 'neighbors' }>;
type Edge = Neighborhood['edges'][number];

function ranked(counts: Record<string, number>) {
  return Object.entries(counts).sort(([a, x], [b, y]) => y - x || a.localeCompare(b));
}

function Distribution({
  counts,
  total,
  entityTypes
}: {
  counts: Record<string, number>;
  total: number;
  entityTypes?: boolean;
}) {
  const { token } = theme.useToken();
  const colors = [token.cyan, token.geekblue, token.purple, token.gold, token.green, token.magenta];
  const entries = ranked(counts);
  const [expanded, setExpanded] = useState(false);
  const listId = useId();
  const shown = expanded ? entries : entries.slice(0, 6);
  const label = copy(entityTypes ? '实体类型' : '关系类型');
  const colorAt = (index: number) =>
    colors[index]
      ? 'color-mix(in srgb, ' + colors[index] + ' 74%, var(--keeco-color-text-secondary))'
      : 'var(--keeco-color-text-tertiary)';
  const sum = entries.reduce((acc, [, count]) => acc + count, 0);
  let end = 0;
  const slices =
    entityTypes && sum
      ? entries.slice(0, 6).map(([, count], index) => {
          const start = end;
          end += (count / sum) * 100;
          return colorAt(index) + ' ' + start + '% ' + end + '%';
        })
      : [];
  if (entries.length > 6) slices.push(colorAt(6) + ' ' + end + '% 100%');
  return (
    <section className="library-distribution">
      <h3>{label}</h3>
      <div className={entityTypes ? 'library-type-breakdown' : undefined}>
        {entityTypes && (
          <div
            className="library-ring"
            style={
              slices.length
                ? { backgroundImage: 'conic-gradient(' + slices.join(',') + ')' }
                : undefined
            }
          >
            <div>
              <strong>{total}</strong>
              <span>{copy('实体')}</span>
            </div>
          </div>
        )}
        {!entityTypes && (
          <div className="library-edge-total">
            <strong>{total}</strong>
            <span>{copy('条关系')}</span>
          </div>
        )}
        <dl id={listId} className={entityTypes ? 'library-legend' : 'library-ranks'}>
          {shown.map(([name, count], index) => (
            <div key={name}>
              <dt>
                {entityTypes && <i aria-hidden style={{ background: colorAt(index) }} />}
                {name}
              </dt>
              <dd>
                {!entityTypes && (
                  <span className="library-meter" aria-hidden>
                    <i style={{ width: (100 * count) / Math.max(entries[0][1], 1) + '%' }} />
                  </span>
                )}
                <span>{count}</span>
              </dd>
            </div>
          ))}
        </dl>
      </div>
      {entries.length > 6 && (
        <Button
          type="link"
          size="small"
          aria-expanded={expanded}
          aria-controls={listId}
          onClick={() => setExpanded(!expanded)}
        >
          {copy(expanded ? '收起' : '展开全部')}
        </Button>
      )}
    </section>
  );
}

export function LibraryGraphOverview({ data }: { data: Overview }) {
  return data.nodes ? (
    <div className="library-distributions">
      <Distribution entityTypes total={data.nodes} counts={data.node_types} />
      <Distribution total={data.edges} counts={data.relations} />
    </div>
  ) : (
    <ContentState title={copy('图谱中暂无实体')} />
  );
}

function Branch({
  edges,
  incoming,
  open
}: {
  edges: Edge[];
  incoming?: boolean;
  open(id: string): void;
}) {
  return (
    <div className="library-map-side" data-direction={incoming ? 'in' : 'out'}>
      <span className="library-direction-label">
        {copy(incoming ? '指向当前实体的关系' : '当前实体指向的关系')}
      </span>
      <ul
        className="library-branch"
        data-direction={incoming ? 'in' : 'out'}
        aria-label={copy(incoming ? '指向当前实体的关系' : '当前实体指向的关系')}
      >
        {edges.map((edge, index) => {
          const id = incoming ? edge.source : edge.target;
          return (
            <li
              key={JSON.stringify([edge.source, edge.relation, edge.target, index])}
              aria-label={[edge.source, edge.relation, edge.target].join(' ')}
            >
              <ListItemButton
                className="library-map-node"
                data-library-item={id}
                onClick={() => open(id)}
                aria-label={id}
              >
                <strong>{id}</strong>
              </ListItemButton>
              <span className="library-edge-name">
                {edge.relation}
                <ArrowRight size={14} aria-hidden />
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

export function LibraryNeighborhood({
  data,
  open
}: {
  data: Neighborhood;
  open(id: string): void;
}) {
  const { token } = theme.useToken();
  const incoming = data.edges.filter((e) => e.target === data.entity && e.source !== data.entity);
  const outgoing = data.edges.filter((e) => e.source === data.entity && e.target !== data.entity);
  const loops = data.edges.filter((e) => e.source === data.entity && e.target === data.entity);
  return (
    <section>
      <div
        className="library-map"
        style={{ '--library-in': token.cyan, '--library-out': token.geekblue } as CSSProperties}
      >
        <div className="library-map-key" aria-hidden>
          {incoming.length > 0 && <span>{copy('指向当前实体的关系')}</span>}
          {outgoing.length > 0 && <span data-direction="out">{copy('当前实体指向的关系')}</span>}
        </div>
        {incoming.length > 0 && <Branch incoming edges={incoming} open={open} />}
        <div className="library-map-focus">
          <span className="library-focus-label">
            <Network size={15} aria-hidden /> {copy('当前实体')}
          </span>
          <h3 tabIndex={-1} data-current-entity>
            {data.entity}
          </h3>
          {!data.truncated && (
            <small>{copy('关系数：{{count}}', { count: data.edges.length })}</small>
          )}
          {loops.map((edge, index) => (
            <span className="library-loop" key={index}>
              <CornerDownLeft size={14} aria-label={copy('自身关系')} />
              {edge.relation}
            </span>
          ))}
        </div>
        {outgoing.length > 0 && <Branch edges={outgoing} open={open} />}
      </div>
      {!data.edges.length && <ContentState title={copy('这个实体暂无关联')} />}
      {data.truncated && (
        <p className="library-meta">
          {copy('仅显示前 {{count}} 条关系', { count: data.edges.length })}
        </p>
      )}
    </section>
  );
}
