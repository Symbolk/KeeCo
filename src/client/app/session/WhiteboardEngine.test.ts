import { describe, expect, it } from 'vitest';
import {
  objectBody,
  objectSvg,
  type BoardObject
} from '../../../../packages/plugins/src/builtin/whiteboard/model';
import {
  bodyFromShape,
  sceneFromObjects,
  entityForShape,
  isLabel
} from '../../../../packages/plugins/src/builtin/whiteboard/client/engine-shapes';
const id = '0194c900-0000-7000-8000-000000000001';
const group = '0194c900-0000-7000-8000-000000000002';
const object = (extra: Record<string, unknown> = {}): BoardObject => ({
  ...objectBody.parse({
    kind: 'stroke',
    x: 100,
    y: 80,
    width: 40,
    height: 20,
    brush: 'pen',
    brushEngine: 'excalidraw',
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
const shape = (value: BoardObject) => sceneFromObjects([value]).elements.find((e) => !isLabel(e))!;
describe('whiteboard engine document boundary', () => {
  it('keeps authoritative IDs, pressure, style and group membership', () => {
    const source = object({ group });
    const native = shape(source);
    expect(native.id).toBe(id);
    expect(entityForShape(native, [source])).toBe(source);
    const { id: _id, version: _version, ...body } = source;
    expect(bodyFromShape(native, source)).toEqual(body);
  });
  it('normalizes negative samples without moving the visible stroke', () => {
    const native = shape(object());
    if (native.type !== 'freedraw') throw Error('expected freedraw');
    const body = bodyFromShape({
      ...native,
      x: 160,
      y: 120,
      points: [
        [0, 0],
        [-20, 20],
        [-40, 10]
      ] as typeof native.points
    });
    expect(body).toMatchObject({
      x: 120,
      y: 120,
      width: 40,
      height: 20,
      points: [
        [40, 0, 0.25],
        [20, 20, 0.75],
        [0, 10, 1]
      ]
    });
  });
  it('submits only object bodies, never SDK keys or metadata', () => {
    const native = { ...shape(object()), id: 'transient-drawing-key' };
    expect(entityForShape(native, [object()])).toBeUndefined();
    expect(bodyFromShape(native)).not.toHaveProperty('id');
    expect(bodyFromShape(native)).not.toHaveProperty('customData');
  });
  it('keeps legacy stroke geometry and rendering when moved or resized', () => {
    const original = object({ brushEngine: undefined });
    const native = shape(original);
    expect(native.type).toBe('image');
    const preview = sceneFromObjects([original]).files[0]!;
    expect(preview.dataURL).toMatch(/^data:image\/svg\+xml;base64,/);
    expect(atob(preview.dataURL.split(',')[1]!)).toContain('viewBox="-8 -8 56 36"');
    expect(bodyFromShape(native, original)).toMatchObject({
      x: original.x,
      y: original.y,
      width: original.width,
      height: original.height
    });
    const body = bodyFromShape({ ...native, x: 134, width: native.width * 2 }, original);
    expect(body).toMatchObject({
      x: 150,
      width: 80,
      brush: 'pen',
      points: [
        [0, 0, 0.25],
        [40, 20, 0.75],
        [80, 10, 1]
      ]
    });
    expect(body.brushEngine).toBeUndefined();
    expect(objectSvg({ ...original, ...body }, [])).toContain('<path');
  });
  it('preserves bound arrow references and creates no separate business entity for labels', () => {
    const arrow = object({
      kind: 'arrow',
      brush: undefined,
      brushEngine: undefined,
      points: [],
      from: id,
      to: group
    });
    expect(bodyFromShape(shape(arrow), arrow)).toMatchObject({
      kind: 'arrow',
      from: id,
      to: group
    });
    const native = shape(object());
    const label = { ...native, id: 'label:' + id, customData: { boardLabelFor: id } };
    expect(isLabel(label)).toBe(true);
    expect(entityForShape(label, [object()])?.id).toBe(id);
  });
});
