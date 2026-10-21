import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import { Maximize } from 'lucide-react';
import {
  TldrawEditor,
  DrawShapeTool,
  defaultTools,
  defaultOverlayUtils,
  react,
  type Editor
} from 'tldraw';
import 'tldraw/tldraw.css';
import { type BoardObject, type BoardBatch, type Whiteboard } from '../model';
import {
  ConfiguredInkShapeUtil,
  BoardSelectionOverlay,
  ObjectShapeUtil,
  ObjectShapeTool,
  bodyFromShape,
  shapeFromObject,
  shapeId,
  entityForShape,
  engineContexts,
  type DrawingTool
} from './engine-shapes';
export type { DrawingTool } from './engine-shapes';

const shapeUtils = [ConfiguredInkShapeUtil, ObjectShapeUtil];
const tools = [...defaultTools, DrawShapeTool, ObjectShapeTool];
const overlays = defaultOverlayUtils.map((util) =>
  util.type === BoardSelectionOverlay.type ? BoardSelectionOverlay : util
);
const options = { maxShapesPerPage: 2000, createTextOnCanvasDoubleClick: false };
function brushCursor(color: string, width: number) {
  const size = Math.min(32, Math.max(12, Math.round(width + 4))),
    center = size / 2;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}"><circle cx="${center}" cy="${center}" r="${center - 1}" fill="white" stroke="#777"/><circle cx="${center}" cy="${center}" r="${center - 2.5}" fill="${color}"/></svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}") ${center} ${center}, default`;
}
interface Props {
  objects: BoardObject[];
  selected: string[];
  onSelect: (ids: string[]) => void;
  tool: DrawingTool;
  color: string;
  lineWidth: number;
  busy: boolean;
  commit: (batch: Omit<BoardBatch, 'key'>) => Promise<Whiteboard>;
  onInteracting: (active: boolean) => void;
  onEdit: (id: string) => void;
  onError: (message: string) => void;
}
const engineTool = (tool: DrawingTool) =>
  tool === 'stroke'
    ? 'draw'
    : tool === 'erase'
      ? 'eraser'
      : ['select', 'hand'].includes(tool)
        ? tool
        : 'keeco-object';

export function WhiteboardCanvas(props: Props) {
  const latest = useRef(props);
  latest.current = props;
  const [editor, setEditor] = useState<Editor>();
  const [zoom, setZoom] = useState(1);
  const baseline = useRef(props.objects);
  const pending = useRef(false),
    dirty = useRef(false),
    failed = useRef(false);
  const mounted = useRef(true);
  const synchronize = useRef<((objects: BoardObject[]) => void) | undefined>(undefined);
  const flushSoon = useRef<(() => void) | undefined>(undefined);

  const mount = useCallback((instance: Editor) => {
    mounted.current = true;
    engineContexts.set(instance, latest.current);
    setEditor(instance);
    instance.user.updateUserPreferences({ colorScheme: 'light', isDynamicSizeMode: false });
    instance.updateInstanceState({ isGridMode: false, isToolLocked: true });
    instance.setCamera({ x: 40, y: 40, z: 1 });
    let timer: ReturnType<typeof setTimeout> | undefined;
    const normalizedBaseline = new Map<string, string>();
    const hydrate = (objects: BoardObject[]) => {
      const wanted = latest.current.selected.map(shapeId);
      instance.store.mergeRemoteChanges(() =>
        instance.run(
          () => {
            const shapes = objects.map(shapeFromObject);
            const wantedIds = new Set(shapes.map((shape) => shape.id));
            instance.deleteShapes(
              [...instance.getCurrentPageShapeIds()].filter((id) => !wantedIds.has(id))
            );
            for (const shape of shapes) {
              const current = instance.getShape(shape.id);
              if (current && current.type !== shape.type) instance.deleteShapes([current.id]);
              if (instance.getShape(shape.id)) instance.updateShapes([shape]);
              else instance.createShapes([shape]);
            }
            instance.setSelectedShapes(wanted.filter((id) => Boolean(instance.getShape(id))));
          },
          { history: 'ignore', ignoreShapeLock: true }
        )
      );
      baseline.current = objects;
      normalizedBaseline.clear();
      for (const shape of instance.getCurrentPageShapes())
        normalizedBaseline.set(shape.id, JSON.stringify(bodyFromShape(shape)));
    };
    synchronize.current = hydrate;
    hydrate(latest.current.objects);
    instance.setCurrentTool(engineTool(latest.current.tool));
    const refreshReadonly = () =>
      instance.updateInstanceState({ isReadonly: pending.current || latest.current.busy });
    const schedule = () => {
      clearTimeout(timer);
      timer = setTimeout(() => void flush(), 16);
    };
    flushSoon.current = schedule;
    const flush = async () => {
      if (!mounted.current || pending.current || failed.current || instance.inputs.getIsPointing())
        return;
      if (!dirty.current) {
        latest.current.onInteracting(false);
        return;
      }
      const current = instance.getCurrentPageShapes();
      const batch: Omit<BoardBatch, 'key'> = { creates: [], updates: [], deletes: [], reads: [] };
      try {
        for (const shape of current) {
          if (shape.rotation !== 0) throw new Error('当前白板不支持旋转，对象已恢复。');
          const original = entityForShape(shape, baseline.current);
          const body = bodyFromShape(shape);
          if (original) {
            const { id, version } = original;
            if (normalizedBaseline.get(shape.id) !== JSON.stringify(body))
              batch.updates.push({ id, version, body });
          } else batch.creates.push({ ref: `drawn${batch.creates.length}`, body });
        }
        for (const object of baseline.current)
          if (!instance.getShape(shapeId(object.id)))
            batch.deletes.push({ id: object.id, version: object.version });
        if (!batch.creates.length && !batch.updates.length && !batch.deletes.length) {
          dirty.current = false;
          latest.current.onInteracting(false);
          return;
        }
        pending.current = true;
        refreshReadonly();
        const next = await latest.current.commit(batch);
        if (!mounted.current) return;
        dirty.current = false;
        hydrate(next.objects);
      } catch (error) {
        if (!mounted.current) return;
        if (pending.current) failed.current = true;
        else {
          dirty.current = false;
          hydrate(baseline.current);
        }
        // The document host retains failed API commands for its existing retry/discard flow.
        latest.current.onError(error instanceof Error ? error.message : '白板未保存，请重试。');
      } finally {
        pending.current = false;
        if (mounted.current) {
          refreshReadonly();
          latest.current.onInteracting(false);
        }
      }
    };
    const beforeCreate = instance.sideEffects.registerBeforeCreateHandler(
      'shape',
      (shape, source) => {
        if (source !== 'user' || shape.type !== 'draw') return shape;
        return {
          ...shape,
          meta: {
            ...shape.meta,
            inkColor: latest.current.color,
            inkWidth: latest.current.lineWidth
          }
        };
      }
    );
    const unlisten = instance.store.listen(
      (change) => {
        const records = [
          ...Object.values(change.changes.added),
          ...Object.values(change.changes.updated).map(([, record]) => record),
          ...Object.values(change.changes.removed)
        ];
        if (!records.some((record) => record.typeName === 'shape')) return;
        dirty.current = true;
        latest.current.onInteracting(true);
        schedule();
      },
      { source: 'user', scope: 'document' }
    );
    const stopSelection = react('whiteboard selection', () => {
      const ids = instance
        .getSelectedShapeIds()
        .flatMap((id) => (baseline.current.some((o) => shapeId(o.id) === id) ? [id.slice(6)] : []));
      if (ids.join(',') !== latest.current.selected.join(',')) latest.current.onSelect(ids);
      setZoom(instance.getZoomLevel());
    });
    const event = () => schedule();
    instance.on('event', event);
    return () => {
      mounted.current = false;
      clearTimeout(timer);
      unlisten();
      beforeCreate();
      stopSelection();
      instance.off('event', event);
      synchronize.current = undefined;
      flushSoon.current = undefined;
      engineContexts.delete(instance);
    };
  }, []);

  useEffect(() => {
    if (!editor) return;
    engineContexts.set(editor, props);
    if (failed.current && !props.busy) {
      failed.current = false;
      dirty.current = false;
    }
    if (!dirty.current && !pending.current && !editor.inputs.getIsPointing())
      synchronize.current?.(props.objects);
    editor.updateInstanceState({ isReadonly: props.busy || pending.current });
  }, [editor, props.objects, props.busy]);
  useEffect(() => {
    if (!editor) return;
    engineContexts.set(editor, props);
    if (!pending.current && !editor.inputs.getIsPointing())
      editor.setCurrentTool(engineTool(props.tool));
  }, [editor, props.tool, props.color, props.lineWidth]);
  useEffect(() => {
    if (!editor || pending.current || editor.inputs.getIsPointing()) return;
    const ids = props.selected.map(shapeId).filter((id) => Boolean(editor.getShape(id)));
    if (ids.join(',') !== editor.getSelectedShapeIds().join(',')) editor.setSelectedShapes(ids);
  }, [editor, props.selected]);

  return (
    <div
      className="wb-canvas-wrap wb-engine"
      role="application"
      aria-label="无限白板"
      data-engine="tldraw"
      data-tool={props.tool}
      style={
        { '--wb-dot-cursor': brushCursor(props.color, props.lineWidth * zoom) } as CSSProperties
      }
      onPointerUpCapture={() => flushSoon.current?.()}
      onPointerCancelCapture={() => flushSoon.current?.()}
    >
      <TldrawEditor
        shapeUtils={shapeUtils}
        tools={tools}
        overlayUtils={overlays}
        initialState="draw"
        options={options}
        licenseKey={import.meta.env.VITE_TLDRAW_LICENSE_KEY || undefined}
        onMount={mount}
      />
      <div className="wb-viewport">
        <button onClick={() => editor?.zoomOut()} aria-label="缩小">
          −
        </button>
        <span>{Math.round(zoom * 100)}%</span>
        <button onClick={() => editor?.zoomIn()} aria-label="放大">
          ＋
        </button>
        <button onClick={() => editor?.zoomToFit()} aria-label="适应内容" title="适应内容">
          <Maximize size={15} />
        </button>
      </div>
    </div>
  );
}
