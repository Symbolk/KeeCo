import {
  BaseBoxShapeTool,
  BaseBoxShapeUtil,
  DrawShapeUtil,
  SVGContainer,
  SelectionForegroundOverlayUtil,
  T,
  b64Vecs,
  getPointsFromDrawSegments,
  useEditor,
  useValue,
  type Editor,
  type TLBaseShape,
  type TLDrawShape,
  type TLShape,
  type TLShapeId,
  type TLShapePartial
} from 'tldraw';
import { objectBody, objectSvg, type BoardObject, type ObjectBody } from '../model';

export type DrawingTool = 'select' | 'hand' | 'erase' | ObjectBody['kind'];
type ObjectProps = { w: number; h: number; body: ObjectBody };
declare module '@tldraw/tlschema' {
  interface TLGlobalShapePropsMap {
    'keeco-object': ObjectProps;
  }
}
export type ObjectShape = TLBaseShape<'keeco-object', ObjectProps>;
export interface EngineContext {
  tool: DrawingTool;
  color: string;
  lineWidth: number;
  objects: BoardObject[];
  onEdit: (id: string) => void;
}
export const engineContexts = new WeakMap<Editor, EngineContext>();

// The document format has no rotation field; keep selection resizing without rotation gestures.
export class BoardSelectionOverlay extends SelectionForegroundOverlayUtil {
  override getOverlays() {
    return super.getOverlays().filter((overlay) => overlay.props.overlayType === 'resize_handle');
  }
}

/** SDK record keys are projections of authoritative IDs, never another entity ID owner. */
export const shapeId = (id: string) => `shape:${id}` as TLShapeId;
export const entityForShape = (shape: TLShape, objects: readonly BoardObject[]) =>
  objects.find((o) => shapeId(o.id) === shape.id);

export function bodyFromShape(shape: TLShape): ObjectBody {
  if (shape.type === 'draw') {
    const points = getPointsFromDrawSegments(
      shape.props.segments,
      shape.props.scaleX,
      shape.props.scaleY
    );
    const minX = points.length ? Math.min(...points.map((p) => p.x)) : 0;
    const minY = points.length ? Math.min(...points.map((p) => p.y)) : 0;
    return objectBody.parse({
      ...(shape.meta.documentStyle as Partial<ObjectBody> | undefined),
      kind: 'stroke',
      x: shape.x + minX,
      y: shape.y + minY,
      width: Math.max(1, ...points.map((p) => p.x - minX)),
      height: Math.max(1, ...points.map((p) => p.y - minY)),
      stroke: shape.meta.inkColor ?? '#111111',
      lineWidth: shape.meta.inkWidth ?? 4,
      brush: shape.props.isPen ? 'pen' : 'mouse',
      locked: shape.isLocked,
      points: points.map((p) => [p.x - minX, p.y - minY, Math.min(1, Math.max(0, p.z ?? 0.5))])
    });
  }
  if (shape.type !== 'keeco-object') throw new Error('不支持的白板对象类型。');
  const { body, w, h } = shape.props;
  return objectBody.parse({
    ...body,
    x: shape.x,
    y: shape.y,
    width: Math.max(1, w),
    height: Math.max(1, h),
    locked: shape.isLocked,
    points: body.points.map(([x, y, p]) => [(x * w) / body.width, (y * h) / body.height, p])
  });
}

export function shapeFromObject(object: BoardObject): TLShapePartial {
  const { id, version: _version, ...body } = object;
  const common = { id: shapeId(id), x: body.x, y: body.y, rotation: 0, isLocked: body.locked };
  if (body.kind === 'stroke' && body.brush)
    return {
      ...common,
      type: 'draw',
      meta: {
        inkColor: body.stroke,
        inkWidth: body.lineWidth,
        documentStyle: {
          text: body.text,
          fill: body.fill,
          fontSize: body.fontSize,
          ...(body.group ? { group: body.group } : {}),
          ...(body.from ? { from: body.from } : {}),
          ...(body.to ? { to: body.to } : {})
        }
      },
      props: {
        segments: [
          {
            type: 'free',
            path: b64Vecs.encodePoints(body.points.map(([x, y, z]) => ({ x, y, z })))
          }
        ],
        color: 'black',
        fill: 'none',
        dash: 'draw',
        size: 'm',
        isComplete: true,
        isClosed: false,
        isPen: body.brush === 'pen',
        scale: 1,
        scaleX: 1,
        scaleY: 1
      }
    };
  return { ...common, type: 'keeco-object', props: { w: body.width, h: body.height, body } };
}

function ObjectGraphic({ shape }: { shape: TLShape }) {
  const editor = useEditor();
  const own = bodyFromShape(shape);
  const peers = useValue(
    'whiteboard connections',
    () => {
      if (own.kind !== 'arrow') return [];
      const context = engineContexts.get(editor);
      return (context?.objects ?? []).map((object) => {
        const current = editor.getShape(shapeId(object.id));
        const body = current ? bodyFromShape(current) : object;
        return {
          ...body,
          id: object.id,
          version: object.version,
          x: body.x - shape.x,
          y: body.y - shape.y
        };
      });
    },
    [editor, shape.x, shape.y, own.kind]
  );
  const object = {
    ...own,
    id: shape.id.slice(6),
    version: 0,
    x: own.x - shape.x,
    y: own.y - shape.y
  };
  return (
    <SVGContainer>
      <g
        data-object-id={object.id}
        aria-label={object.text || object.kind}
        dangerouslySetInnerHTML={{ __html: objectSvg(object, peers) }}
      />
    </SVGContainer>
  );
}

export class ObjectShapeUtil extends BaseBoxShapeUtil<ObjectShape> {
  static override type = 'keeco-object' as const;
  static override props = { w: T.number, h: T.number, body: T.any as T.Validator<ObjectBody> };
  override getDefaultProps(): ObjectProps {
    const config = engineContexts.get(this.editor);
    const tool = config?.tool ?? 'rect';
    const body = objectBody.parse({
      kind: ['select', 'hand', 'erase', 'stroke'].includes(tool) ? 'rect' : tool,
      x: 0,
      y: 0,
      width: 160,
      height: 80,
      stroke: config?.color ?? '#111111',
      lineWidth: config?.lineWidth ?? 4,
      fill: tool === 'sticky' ? '#fff0bb' : 'none',
      text: tool === 'frame' ? '分区' : ''
    });
    return { w: 160, h: 80, body };
  }
  override canEdit() {
    return false;
  }
  override canBind() {
    return false;
  }
  override hideRotateHandle() {
    return true;
  }
  override component(shape: ObjectShape) {
    return <ObjectGraphic shape={shape} />;
  }
  override getIndicatorPath(shape: ObjectShape) {
    const path = new Path2D();
    path.rect(0, 0, shape.props.w, shape.props.h);
    return path;
  }
  override onDoubleClick(shape: ObjectShape) {
    const config = engineContexts.get(this.editor),
      object = entityForShape(shape, config?.objects ?? []);
    if (object) config?.onEdit(object.id);
  }
}

/** Keep the SDK's draw tool, input sampling, hit testing and resize behavior.
 * Render its decoded samples through the shared document renderer so exports and old boards agree.
 */
export class InkShapeUtil extends DrawShapeUtil {
  override hideRotateHandle() {
    return true;
  }
  override component(shape: TLDrawShape) {
    return <ObjectGraphic shape={shape} />;
  }
}
export const ConfiguredInkShapeUtil = InkShapeUtil.configure({
  maxPointsPerShape: 1000,
  getCustomDisplayValues: (_editor, shape) => ({
    strokeColor: String(shape.meta.inkColor ?? '#111111'),
    strokeWidth: Number(shape.meta.inkWidth ?? 4)
  })
});
export class ObjectShapeTool extends BaseBoxShapeTool {
  static override id = 'keeco-object';
  override shapeType = 'keeco-object' as const;
}
