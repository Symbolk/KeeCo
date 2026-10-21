import { useEffect, useId, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import {
  objectBody,
  objectSvg,
  bounds,
  type BoardObject,
  type ObjectBody,
  type BoardBatch
} from '../model';

export type DrawingTool = 'select' | 'hand' | 'erase' | ObjectBody['kind'];
export function WhiteboardCanvas({
  objects,
  selected,
  onSelect,
  tool,
  color,
  lineWidth,
  busy,
  commit,
  onEdit
}: {
  objects: BoardObject[];
  selected: string[];
  onSelect: (ids: string[]) => void;
  tool: DrawingTool;
  color: string;
  lineWidth: number;
  busy: boolean;
  commit: (batch: Omit<BoardBatch, 'key'>) => Promise<void>;
  onEdit: (id: string) => void;
}) {
  const svg = useRef<SVGSVGElement>(null);
  const gridId = useId();
  const [view, setView] = useState({ x: -40, y: -40, scale: 1 });
  const [draft, setDraft] = useState<BoardObject>();
  const [moves, setMoves] = useState<BoardObject[]>([]);
  const [box, setBox] = useState<{ x: number; y: number; width: number; height: number }>();
  const lastTap = useRef<{ id: string; at: number } | undefined>(undefined);
  const gesture = useRef<
    | {
        kind: 'pan' | 'draw' | 'move' | 'box' | 'resize';
        pointer: number;
        startX: number;
        startY: number;
        clientX: number;
        clientY: number;
        originals: BoardObject[];
        view: typeof view;
        points: [number, number, number][];
        from?: string;
      }
    | undefined
  >(undefined);
  const viewRef = useRef(view);
  viewRef.current = view;
  const point = (e: { clientX: number; clientY: number }) => {
    const r = svg.current!.getBoundingClientRect();
    return {
      x: viewRef.current.x + (e.clientX - r.left) / viewRef.current.scale,
      y: viewRef.current.y + (e.clientY - r.top) / viewRef.current.scale
    };
  };
  useEffect(() => {
    const el = svg.current;
    if (!el) return;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const p = point(e),
        rect = el.getBoundingClientRect();
      setView((v) => {
        const scale = Math.min(4, Math.max(0.1, v.scale * Math.exp(-e.deltaY * 0.001)));
        return {
          scale,
          x: p.x - (e.clientX - rect.left) / scale,
          y: p.y - (e.clientY - rect.top) / scale
        };
      });
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, []);
  const fresh = (x: number, y: number): BoardObject => ({
    ...objectBody.parse({
      kind: tool === 'select' || tool === 'hand' || tool === 'erase' ? 'rect' : tool,
      x,
      y,
      width: 160,
      height: 80,
      stroke: color,
      lineWidth,
      fill: tool === 'sticky' ? '#fff0bb' : 'none',
      text: tool === 'text' ? '双击编辑文字' : tool === 'frame' ? '分区' : ''
    }),
    id: 'draft',
    version: 0
  });
  const hitId = (e: ReactPointerEvent) =>
    (e.target as Element).closest('[data-object-id]')?.getAttribute('data-object-id');
  const down = (e: ReactPointerEvent<SVGSVGElement>) => {
    if (busy || gesture.current || (e.button !== 0 && e.button !== 1)) return;
    e.currentTarget.focus();
    const p = point(e),
      id = hitId(e),
      target = objects.find((o) => o.id === id);
    const initial = {
      pointer: e.pointerId,
      startX: p.x,
      startY: p.y,
      clientX: e.clientX,
      clientY: e.clientY,
      view,
      originals: [] as BoardObject[],
      points: [[p.x, p.y, e.pressure || 0.5]] as [number, number, number][]
    };
    if (tool === 'erase') {
      if (target && !target.locked)
        void commit({
          creates: [],
          updates: [],
          reads: [],
          deletes: [{ id: target.id, version: target.version }]
        }).catch(() => {});
      return;
    }
    if (tool === 'hand' || e.button === 1) gesture.current = { ...initial, kind: 'pan' };
    else if ((e.target as Element).getAttribute('data-resize') && target && !target.locked)
      gesture.current = { ...initial, kind: 'resize', originals: [target] };
    else if (tool === 'select') {
      if (target) {
        const group = target.group
          ? objects
              .filter((o) => o.group === target.group || o.id === target.group)
              .map((o) => o.id)
          : [target.id];
        const ids = e.shiftKey
          ? selected.includes(target.id)
            ? selected.filter((id) => !group.includes(id))
            : [...new Set([...selected, ...group])]
          : selected.includes(target.id)
            ? selected
            : group;
        onSelect(ids);
        gesture.current = {
          ...initial,
          kind: 'move',
          originals: objects.filter((o) => ids.includes(o.id) && !o.locked)
        };
      } else {
        if (!e.shiftKey) onSelect([]);
        gesture.current = { ...initial, kind: 'box' };
      }
    } else if (tool !== 'image') {
      gesture.current = {
        ...initial,
        kind: 'draw',
        ...(tool === 'arrow' && id ? { from: id } : {})
      };
      setDraft(fresh(p.x, p.y));
    }
    if (gesture.current) e.currentTarget.setPointerCapture(e.pointerId);
  };
  const move = (e: ReactPointerEvent<SVGSVGElement>) => {
    const g = gesture.current;
    if (!g || g.pointer !== e.pointerId) return;
    const p = point(e),
      dx = p.x - g.startX,
      dy = p.y - g.startY;
    if (g.kind === 'pan')
      setView({
        ...g.view,
        x: g.view.x - (e.clientX - g.clientX) / g.view.scale,
        y: g.view.y - (e.clientY - g.clientY) / g.view.scale
      });
    else if (g.kind === 'move')
      setMoves(g.originals.map((o) => ({ ...o, x: o.x + dx, y: o.y + dy })));
    else if (g.kind === 'resize')
      setMoves(
        g.originals.map((o) => ({
          ...o,
          width: Math.max(24, o.width + dx),
          height: Math.max(24, o.height + dy)
        }))
      );
    else if (g.kind === 'box')
      setBox({
        x: Math.min(p.x, g.startX),
        y: Math.min(p.y, g.startY),
        width: Math.abs(dx),
        height: Math.abs(dy)
      });
    else if (tool === 'stroke') {
      if (g.points.length < 10000) g.points.push([p.x, p.y, e.pressure || 0.5]);
      const minX = Math.min(...g.points.map((p) => p[0])),
        minY = Math.min(...g.points.map((p) => p[1]));
      setDraft({
        ...fresh(minX, minY),
        width: Math.max(1, Math.max(...g.points.map((p) => p[0])) - minX),
        height: Math.max(1, Math.max(...g.points.map((p) => p[1])) - minY),
        points: g.points.map(([x, y, pressure]) => [x - minX, y - minY, pressure])
      });
    } else
      setDraft({
        ...fresh(Math.min(p.x, g.startX), Math.min(p.y, g.startY)),
        width: Math.max(20, Math.abs(dx)),
        height: Math.max(20, Math.abs(dy)),
        ...(g.from ? { from: g.from } : {}),
        ...(tool === 'arrow'
          ? {
              points: [
                [Math.max(0, -dx), Math.max(0, -dy), 0.5],
                [Math.max(0, dx), Math.max(0, dy), 0.5]
              ] as [number, number, number][]
            }
          : {})
      });
  };
  const up = async (e: ReactPointerEvent<SVGSVGElement>) => {
    const g = gesture.current;
    if (!g || g.pointer !== e.pointerId) return;
    gesture.current = undefined;
    e.currentTarget.releasePointerCapture(e.pointerId);
    if (
      g.kind === 'move' &&
      g.originals.length === 1 &&
      Math.hypot(e.clientX - g.clientX, e.clientY - g.clientY) < 3
    ) {
      const id = g.originals[0]!.id;
      if (lastTap.current?.id === id && e.timeStamp - lastTap.current.at < 450) {
        lastTap.current = undefined;
        onEdit(id);
      } else lastTap.current = { id, at: e.timeStamp };
      setMoves([]);
      return;
    }
    if (g.kind === 'box') {
      if (box)
        onSelect(
          objects
            .filter(
              (o) =>
                o.x >= box.x &&
                o.y >= box.y &&
                o.x + o.width <= box.x + box.width &&
                o.y + o.height <= box.y + box.height
            )
            .map((o) => o.id)
        );
      setBox(undefined);
      return;
    }
    try {
      if ((g.kind === 'move' || g.kind === 'resize') && moves.length)
        await commit({
          creates: [],
          deletes: [],
          reads: [],
          updates: moves.map(({ id, version, ...body }) => ({ id, version, body }))
        });
      if (g.kind === 'draw' && draft) {
        const { id: _id, version: _version, ...body } = draft;
        if (body.kind === 'stroke' && body.points.length < 2)
          body.points = [
            [0, 0, 0.5],
            [1, 1, 0.5]
          ];
        if (body.kind === 'arrow') {
          const p = point(e);
          const target = [...objects]
            .reverse()
            .find(
              (o) =>
                o.id !== g.from &&
                p.x >= o.x &&
                p.x <= o.x + o.width &&
                p.y >= o.y &&
                p.y <= o.y + o.height
            );
          if (target) body.to = target.id;
        }
        await commit({ creates: [{ ref: 'drawn', body }], updates: [], deletes: [], reads: [] });
      }
    } catch {
      /* Parent retains the exact failed command and offers retry or discard. */
    } finally {
      setMoves([]);
      setDraft(undefined);
    }
  };
  const rendered = objects.map((o) => moves.find((m) => m.id === o.id) ?? o);
  const fit = () => {
    const b = bounds(objects),
      r = svg.current!.getBoundingClientRect();
    setView({
      x: b.x,
      y: b.y,
      scale: Math.min(2, Math.max(0.1, Math.min(r.width / b.width, r.height / b.height)))
    });
  };
  return (
    <div className="wb-canvas-wrap">
      <svg
        ref={svg}
        className="wb-canvas"
        role="application"
        aria-label="无限白板"
        tabIndex={0}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={(e) => void up(e)}
        onPointerCancel={() => {
          gesture.current = undefined;
          setMoves([]);
          setDraft(undefined);
          setBox(undefined);
        }}
        onDoubleClick={(e) => {
          const id = (e.target as Element)
            .closest('[data-object-id]')
            ?.getAttribute('data-object-id');
          if (id && tool === 'select') onEdit(id);
        }}
        style={{ cursor: tool === 'hand' ? 'grab' : tool === 'select' ? 'default' : 'crosshair' }}
      >
        <defs>
          <pattern
            id={gridId}
            width={24 * view.scale}
            height={24 * view.scale}
            patternUnits="userSpaceOnUse"
            x={-view.x * view.scale}
            y={-view.y * view.scale}
          >
            <circle cx="1" cy="1" r="0.8" fill="currentColor" opacity="0.15" />
          </pattern>
        </defs>
        <rect width="100%" height="100%" fill={`url(#${gridId})`} />
        <g transform={`scale(${view.scale}) translate(${-view.x} ${-view.y})`}>
          {rendered.map((o) => (
            <g key={o.id} data-object-id={o.id} aria-label={o.text || o.kind}>
              <rect x={o.x} y={o.y} width={o.width} height={o.height} fill="transparent" />
              <g dangerouslySetInnerHTML={{ __html: objectSvg(o, rendered) }} />
              {selected.includes(o.id) && (
                <>
                  <rect
                    x={o.x - 4}
                    y={o.y - 4}
                    width={o.width + 8}
                    height={o.height + 8}
                    fill="none"
                    stroke="#19805c"
                    strokeWidth={1.5 / view.scale}
                  />
                  <rect
                    data-resize="true"
                    x={o.x + o.width - 5}
                    y={o.y + o.height - 5}
                    width={10}
                    height={10}
                    fill="#19805c"
                  />
                </>
              )}
            </g>
          ))}
          {draft && (
            <g opacity="0.65" dangerouslySetInnerHTML={{ __html: objectSvg(draft, rendered) }} />
          )}
          {box && (
            <rect
              {...box}
              fill="#19805c"
              fillOpacity="0.08"
              stroke="#19805c"
              strokeWidth={1 / view.scale}
            />
          )}
        </g>
      </svg>
      {!objects.length && !draft && (
        <div className="wb-empty">
          <strong>从一个想法开始</strong>
          <span>自由书写、放置文字，或邀请智能体一起绘制。</span>
        </div>
      )}
      <div className="wb-viewport">
        <button
          onClick={() => setView((v) => ({ ...v, scale: Math.max(0.1, v.scale / 1.2) }))}
          aria-label="缩小"
        >
          −
        </button>
        <span>{Math.round(view.scale * 100)}%</span>
        <button
          onClick={() => setView((v) => ({ ...v, scale: Math.min(4, v.scale * 1.2) }))}
          aria-label="放大"
        >
          ＋
        </button>
        <button onClick={fit}>适应内容</button>
      </div>
    </div>
  );
}
