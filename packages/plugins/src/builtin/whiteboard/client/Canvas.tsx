import { Maximize } from 'lucide-react';
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent
} from 'react';
import {
  objectBody,
  objectSvg,
  bounds,
  type BoardObject,
  type ObjectBody,
  type BoardBatch
} from '../model';

function brushCursor(color: string, width: number) {
  const size = Math.min(32, Math.max(12, Math.round(width + 4))),
    center = size / 2;
  const image = `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}"><circle cx="${center}" cy="${center}" r="${center - 1}" fill="white" stroke="#777"/><circle cx="${center}" cy="${center}" r="${center - 2.5}" fill="${color}"/></svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(image)}") ${center} ${center}, default`;
}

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
  onInteracting,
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
  onInteracting: (active: boolean) => void;
  onEdit: (id: string) => void;
}) {
  const svg = useRef<SVGSVGElement>(null);
  const [pointerFocus, setPointerFocus] = useState(false);
  const [view, setView] = useState({ x: -40, y: -40, scale: 1 });
  const [draft, setDraft] = useState<BoardObject>();
  const draftRef = useRef<BoardObject | undefined>(undefined);
  const frame = useRef<number | undefined>(undefined);
  const updateDraft = (next: BoardObject | undefined) => {
    draftRef.current = next;
    if (frame.current === undefined)
      frame.current = requestAnimationFrame(() => {
        frame.current = undefined;
        setDraft(draftRef.current);
      });
  };
  useEffect(
    () => () => {
      if (frame.current !== undefined) cancelAnimationFrame(frame.current);
    },
    []
  );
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
        brush: 'pen' | 'mouse';
      }
    | undefined
  >(undefined);
  const viewRef = useRef(view);
  viewRef.current = view;
  const point = (e: { clientX: number; clientY: number }) => {
    const matrix = svg.current!.getScreenCTM();
    const local = matrix
      ? new DOMPoint(e.clientX, e.clientY).matrixTransform(matrix.inverse())
      : new DOMPoint(0, 0);
    return {
      x: viewRef.current.x + local.x / viewRef.current.scale,
      y: viewRef.current.y + local.y / viewRef.current.scale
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
      text: tool === 'frame' ? '分区' : ''
    }),
    id: 'draft',
    version: 0
  });
  const hitId = (e: ReactPointerEvent) =>
    (e.target as Element).closest('[data-object-id]')?.getAttribute('data-object-id');
  const down = (e: ReactPointerEvent<SVGSVGElement>) => {
    if (busy || gesture.current || (e.button !== 0 && e.button !== 1)) return;
    e.preventDefault();
    setPointerFocus(true);
    e.currentTarget.focus();
    const p = point(e),
      id = hitId(e),
      target = objects.find((o) => o.id === id);
    const initial = {
      brush: e.pointerType === 'pen' ? ('pen' as const) : ('mouse' as const),
      pointer: e.pointerId,
      startX: p.x,
      startY: p.y,
      clientX: e.clientX,
      clientY: e.clientY,
      view,
      originals: [] as BoardObject[],
      points: [[p.x, p.y, e.pointerType === 'pen' ? e.pressure : 0.5]] as [number, number, number][]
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
      updateDraft({
        ...fresh(p.x, p.y),
        ...(tool === 'stroke'
          ? { width: 1, height: 1, brush: initial.brush, points: [[0, 0, initial.points[0]![2]]] }
          : {})
      });
    }
    if (gesture.current) {
      onInteracting(true);
      e.currentTarget.setPointerCapture(e.pointerId);
    }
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
      const samples = e.nativeEvent.getCoalescedEvents?.() ?? [];
      for (const sample of samples.length ? samples : [e]) {
        if (g.points.length >= 10000) break;
        const at = point(sample);
        const previous = g.points[g.points.length - 1]!;
        if (at.x !== previous[0] || at.y !== previous[1])
          g.points.push([at.x, at.y, g.brush === 'pen' ? sample.pressure : 0.5]);
      }
      const minX = Math.min(...g.points.map((p) => p[0])),
        minY = Math.min(...g.points.map((p) => p[1]));
      updateDraft({
        ...fresh(minX, minY),
        brush: g.brush,
        width: Math.max(1, Math.max(...g.points.map((p) => p[0])) - minX),
        height: Math.max(1, Math.max(...g.points.map((p) => p[1])) - minY),
        points: g.points.map(([x, y, pressure]) => [x - minX, y - minY, pressure])
      });
    } else
      updateDraft({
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
    if (
      g.kind === 'draw' &&
      (tool === 'stroke' || Math.hypot(e.clientX - g.clientX, e.clientY - g.clientY) >= 3)
    )
      move(e);
    const finalDraft = draftRef.current;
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
      onInteracting(false);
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
      onInteracting(false);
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
      if (g.kind === 'draw' && finalDraft) {
        const { id: _id, version: _version, ...body } = finalDraft;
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
      onInteracting(false);
      setMoves([]);
      updateDraft(undefined);
    }
  };
  const rendered = useMemo(
    () => objects.map((o) => moves.find((m) => m.id === o.id) ?? o),
    [objects, moves]
  );
  const renderedSvg = useMemo(() => rendered.map((o) => objectSvg(o, rendered)), [rendered]);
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
        data-pointer-focus={pointerFocus}
        onKeyDown={() => setPointerFocus(false)}
        onBlur={() => setPointerFocus(false)}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={(e) => void up(e)}
        onPointerCancel={() => {
          onInteracting(false);
          gesture.current = undefined;
          setMoves([]);
          updateDraft(undefined);
          setBox(undefined);
        }}
        onDoubleClick={(e) => {
          const id = (e.target as Element)
            .closest('[data-object-id]')
            ?.getAttribute('data-object-id');
          if (id && tool === 'select') onEdit(id);
        }}
        style={{
          cursor:
            tool === 'stroke'
              ? brushCursor(color, lineWidth * view.scale)
              : tool === 'hand'
                ? 'grab'
                : tool === 'text'
                  ? 'text'
                  : 'default'
        }}
      >
        <g transform={`scale(${view.scale}) translate(${-view.x} ${-view.y})`}>
          {rendered.map((o, index) => (
            <g key={o.id} data-object-id={o.id} aria-label={o.text || o.kind}>
              <rect x={o.x} y={o.y} width={o.width} height={o.height} fill="transparent" />
              <g dangerouslySetInnerHTML={{ __html: renderedSvg[index]! }} />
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
            <g
              pointerEvents="none"
              dangerouslySetInnerHTML={{ __html: objectSvg(draft, rendered) }}
            />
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
        <button onClick={fit} aria-label="适应内容" title="适应内容">
          <Maximize size={15} />
        </button>
      </div>
    </div>
  );
}
