import type { ExcalidrawElement, FileId } from '@excalidraw/excalidraw/element/types';
import type { BinaryFileData, BinaryFiles } from '@excalidraw/excalidraw/types';
import {
  arrowEnds,
  objectBody,
  objectSvg,
  textLines,
  type BoardObject,
  type ObjectBody
} from '../model';

const svgDataUrl = (svg: string) =>
  `data:image/svg+xml;base64,${btoa(Array.from(new TextEncoder().encode(svg), (byte) => String.fromCharCode(byte)).join(''))}`;

export type DrawingTool = 'select' | 'hand' | 'erase' | ObjectBody['kind'];
export const isLabel = (element: ExcalidrawElement) =>
  typeof element.customData?.boardLabelFor === 'string';
const mainId = (element: ExcalidrawElement) =>
  isLabel(element) ? String(element.customData?.boardLabelFor) : element.id;
export const entityForShape = (element: ExcalidrawElement, objects: readonly BoardObject[]) =>
  objects.find((o) => o.id === mainId(element));

/** SDK IDs stay transient until the document service assigns authoritative IDs. */
export function bodyFromShape(
  element: ExcalidrawElement,
  original?: BoardObject,
  tool?: DrawingTool
): ObjectBody {
  const { id: _id, version: _version, ...previous } = original ?? {};
  const kind =
    original?.kind ??
    (
      {
        rectangle: tool === 'sticky' ? 'sticky' : tool === 'frame' ? 'frame' : 'rect',
        freedraw: 'stroke',
        line: 'stroke',
        ellipse: 'ellipse',
        diamond: 'diamond',
        arrow: 'arrow',
        text: 'text'
      } as Record<string, ObjectBody['kind']>
    )[element.type];
  if (!kind) throw Error('当前白板不支持此对象类型。');
  const body = {
    ...previous,
    kind,
    x: element.x,
    y: element.y,
    width: Math.max(1, element.width),
    height: Math.max(1, element.height),
    stroke: element.strokeColor === 'transparent' ? 'none' : element.strokeColor,
    fill: element.backgroundColor === 'transparent' ? 'none' : element.backgroundColor,
    lineWidth:
      kind === 'stroke' && element.type === 'freedraw'
        ? element.strokeWidth * 4.25
        : element.strokeWidth,
    locked: element.locked
  };
  if (element.type === 'freedraw' || element.type === 'line' || element.type === 'arrow') {
    const points = element.points;
    const minX = Math.min(0, ...points.map((p) => p[0])),
      minY = Math.min(0, ...points.map((p) => p[1]));
    const maxX = Math.max(0, ...points.map((p) => p[0])),
      maxY = Math.max(0, ...points.map((p) => p[1]));
    const converted = points.map(([x, y], i) => [
      x - minX,
      y - minY,
      element.type === 'freedraw' ? (element.pressures[i] ?? 0.5) : 0.5
    ]);
    if (element.type === 'freedraw')
      return objectBody.parse({
        ...body,
        x: element.x + minX,
        y: element.y + minY,
        width: Math.max(1, maxX - minX),
        height: Math.max(1, maxY - minY),
        points: converted,
        brush: element.simulatePressure ? 'mouse' : 'pen',
        brushEngine: 'excalidraw'
      });
    if (kind === 'arrow')
      return objectBody.parse({ ...body, points: points.map(([x, y]) => [x, y, 0.5]) });
    return objectBody.parse({
      ...body,
      x: element.x + minX,
      y: element.y + minY,
      width: Math.max(1, maxX - minX),
      height: Math.max(1, maxY - minY),
      points: converted
    });
  }
  // Old stroke previews keep their original renderer while native handles transform their geometry.
  if (original?.kind === 'stroke') {
    const padding = original.lineWidth * 2;
    const sx = element.width / (original.width + padding * 2),
      sy = element.height / (original.height + padding * 2);
    return objectBody.parse({
      ...previous,
      x: element.x + padding * sx,
      y: element.y + padding * sy,
      width: Math.max(1, original.width * sx),
      height: Math.max(1, original.height * sy),
      locked: element.locked,
      points: original.points.map(([x, y, p]) => [x * sx, y * sy, p])
    });
  }
  if (element.type === 'text')
    return objectBody.parse({ ...body, text: element.originalText, fontSize: element.fontSize });
  return objectBody.parse(body);
}

export function sceneFromObjects(objects: readonly BoardObject[], files: BinaryFiles = {}) {
  const drafts: Array<Record<string, unknown>> = [];
  const images: BinaryFileData[] = [];
  for (const object of objects) {
    const base = {
      id: object.id,
      x: object.x,
      y: object.y,
      width: object.width,
      height: object.height,
      strokeColor: object.stroke === 'none' ? 'transparent' : object.stroke,
      backgroundColor: object.fill === 'none' ? 'transparent' : object.fill,
      strokeWidth: object.lineWidth,
      fillStyle: 'solid' as const,
      strokeStyle: object.kind === 'frame' ? ('dashed' as const) : ('solid' as const),
      roughness: 0,
      angle: 0,
      seed: 1,
      version: object.version,
      versionNonce: 0,
      isDeleted: false,
      locked: object.locked,
      groupIds: [],
      frameId: null,
      roundness: null,
      opacity: 100
    };
    if (
      object.kind === 'image' ||
      (object.kind === 'stroke' && object.brushEngine !== 'excalidraw')
    ) {
      const fileId = `preview:${object.id}:${object.version}` as FileId;
      const padding = object.kind === 'stroke' ? object.lineWidth * 2 : 0;
      const width = object.width + padding * 2,
        height = object.height + padding * 2;
      const svg = objectSvg({ ...object, x: 0, y: 0 }, []);
      const dataURL =
        object.kind === 'image'
          ? object.image!
          : svgDataUrl(
              `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="${-padding} ${-padding} ${width} ${height}">${svg}</svg>`
            );
      if (!files[fileId])
        images.push({
          id: fileId,
          dataURL: dataURL as BinaryFileData['dataURL'],
          mimeType: (object.kind === 'image'
            ? dataURL.slice(5, dataURL.indexOf(';'))
            : 'image/svg+xml') as BinaryFileData['mimeType'],
          created: 0
        });
      drafts.push({
        ...base,
        x: object.x - padding,
        y: object.y - padding,
        width,
        height,
        type: 'image',
        fileId,
        status: 'saved',
        scale: [1, 1],
        crop: null
      });
    } else if (object.kind === 'stroke') {
      drafts.push({
        ...base,
        type: 'freedraw',
        strokeWidth: object.lineWidth / 4.25,
        points: object.points.map(([x, y]) => [x, y]),
        pressures: object.brush === 'pen' ? object.points.map((p) => p[2]) : [],
        simulatePressure: object.brush !== 'pen',
        lastCommittedPoint: object.points.length ? object.points.at(-1)!.slice(0, 2) : [0, 0]
      });
    } else if (object.kind === 'arrow') {
      const ends = arrowEnds(object, objects);
      drafts.push({
        ...base,
        type: 'arrow',
        x: ends.x1,
        y: ends.y1,
        points: [
          [0, 0],
          [ends.x2 - ends.x1, ends.y2 - ends.y1]
        ],
        startBinding: null,
        endBinding: null,
        startArrowhead: null,
        endArrowhead: 'arrow',
        elbowed: false
      });
    } else if (object.kind === 'text') {
      drafts.push({
        ...base,
        type: 'text',
        text: object.text || ' ',
        originalText: object.text,
        fontFamily: 2,
        fontSize: object.fontSize,
        textAlign: 'left',
        verticalAlign: 'top',
        lineHeight: 1.4,
        autoResize: false,
        containerId: null
      });
    } else {
      const labelId = `label:${object.id}`;
      drafts.push({
        ...base,
        type:
          object.kind === 'ellipse'
            ? 'ellipse'
            : object.kind === 'diamond'
              ? 'diamond'
              : 'rectangle',
        boundElements: object.text ? [{ id: labelId, type: 'text' }] : null
      });
      if (object.text)
        drafts.push({
          ...base,
          id: labelId,
          type: 'text',
          x: object.x + 10,
          y: object.y + 8,
          width: Math.max(1, object.width - 20),
          height: Math.max(object.fontSize * 1.4, object.height - 16),
          text: textLines(object).join('\n'),
          originalText: object.text,
          fontFamily: 2,
          fontSize: object.fontSize,
          textAlign: 'left',
          verticalAlign: 'top',
          lineHeight: 1.4,
          autoResize: false,
          containerId: object.id,
          customData: { boardLabelFor: object.id }
        });
    }
  }
  return { elements: drafts as unknown as ExcalidrawElement[], files: images };
}
