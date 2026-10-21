import { describe, expect, it } from 'vitest';
import type { TLShape } from 'tldraw';
import {
  objectBody,
  type BoardObject
} from '../../../../packages/plugins/src/builtin/whiteboard/model';
import {
  bodyFromShape,
  shapeFromObject,
  entityForShape
} from '../../../../packages/plugins/src/builtin/whiteboard/client/engine-shapes';

const id = '0194c900-0000-7000-8000-000000000001';
const group = '0194c900-0000-7000-8000-000000000002';
const object = (extra: Record<string, unknown>): BoardObject => ({
  ...objectBody.parse({
    kind: 'stroke',
    x: 100,
    y: 80,
    width: 40,
    height: 20,
    brush: 'pen',
    points: [
      [0, 0, 0.25],
      [20, 20, 0.75],
      [40, 10, 1]
    ],
    stroke: '#123456',
    lineWidth: 4,
    ...extra
  }),
  id,
  version: 3
});
const shape = (value: BoardObject) => shapeFromObject(value) as TLShape;

describe('whiteboard engine document boundary', () => {
  it('projects authoritative IDs and preserves pressure, style and group membership', () => {
    const source = object({ group, text: '笔迹', fontSize: 24 });
    const native = shape(source);
    expect(native.id).toBe(`shape:${id}`);
    expect(entityForShape(native, [source])).toBe(source);
    const { id: _id, version: _version, ...body } = source;
    expect(bodyFromShape(native)).toEqual(body);
  });
  it('converts movement and reflected resize into normalized document coordinates', () => {
    const native = shape(object({}));
    if (native.type !== 'draw') throw Error('expected native drawing');
    native.x = 160;
    native.y = 120;
    native.props.scaleX = -2;
    native.props.scaleY = 2;
    const body = bodyFromShape(native);
    expect(body.x).toBe(80);
    expect(body.y).toBe(120);
    expect(body.width).toBe(80);
    expect(body.height).toBe(40);
    expect(body.points).toEqual([
      [80, 0, 0.25],
      [40, 40, 0.75],
      [0, 20, 1]
    ]);
  });
  it('never submits the SDK temporary ID or record metadata as an entity', () => {
    const native = { ...shape(object({})), id: 'shape:temporary-drawing-key' } as TLShape;
    expect(entityForShape(native, [object({})])).toBeUndefined();
    expect(bodyFromShape(native)).not.toHaveProperty('id');
    expect(bodyFromShape(native)).not.toHaveProperty('meta');
  });
  it('keeps legacy strokes and arrow references in the original format', () => {
    const legacy = object({ brush: undefined });
    expect(shape(legacy).type).toBe('keeco-object');
    const arrow = object({ kind: 'arrow', brush: undefined, points: [], from: id, to: group });
    expect(bodyFromShape(shape(arrow))).toMatchObject({ kind: 'arrow', from: id, to: group });
    expect(bodyFromShape(shape(legacy)).brush).toBeUndefined();
  });
});
