import { createCanvas, GlobalFonts, loadImage } from '@napi-rs/canvas';
import { imageSize } from 'image-size';
import {
  bounds,
  escapeXml,
  objectBody,
  objectSvg,
  type BoardObject
} from '@keeco/plugins/builtin/whiteboard';

/** Rasterize only the original server-owned object renderer, never client SVG or URLs. */
export async function renderWhiteboardPng(objects: BoardObject[]): Promise<Buffer> {
  if (!objects.length || objects.length > 2000) throw new Error('请选择白板内容后重试。');
  const images = new Map<string, { bytes: Buffer; width: number; height: number }>();
  let pixels = 0;
  for (const object of objects) {
    const { id: _id, version: _version, ...body } = object;
    objectBody.parse(body);
    if (object.kind === 'image') {
      if (!object.image) throw new Error('白板图片内容缺失。');
      const bytes = Buffer.from(object.image.slice(object.image.indexOf(',') + 1), 'base64');
      const size = imageSize(bytes);
      if (
        !['png', 'jpg', 'webp'].includes(size.type ?? '') ||
        !size.width ||
        !size.height ||
        size.width > 16384 ||
        size.height > 16384 ||
        size.width * size.height > 16_000_000
      )
        throw new Error('白板图片超过处理容量。');
      pixels += size.width * size.height;
      if (pixels > 16_000_000) throw new Error('白板图片总量超过处理容量。');
      images.set(object.id, { bytes, width: size.width, height: size.height });
    }
  }
  // Use real host resources, as the original Office renderer does. Generic SVG
  // sans-serif can resolve some Chinese glyphs to LastResort boxes on this host.
  let fontFamily = 'sans-serif';
  if (
    objects.some((object) =>
      /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(object.text)
    )
  ) {
    const families = GlobalFonts.families;
    const available = [
      'Noto Sans CJK SC',
      'Noto Sans SC',
      'Source Han Sans SC',
      'PingFang SC',
      'Microsoft YaHei',
      'Hiragino Sans GB',
      'Heiti SC',
      'Heiti TC',
      'Arial Unicode MS',
      'WenQuanYi Zen Hei'
    ].flatMap((name) => {
      const family = families.find((item) => item.family === name);
      return family ? [family] : [];
    });
    const family =
      available.find((item) =>
        item.styles.some((style) => style.weight === 400 && style.style === 'normal')
      ) ?? available[0];
    if (!family)
      throw Object.assign(new Error('当前宿主缺少白板中文字体，无法生成包含这些文字的图片。'), {
        statusCode: 503
      });
    fontFamily = family.family;
  }
  const box = bounds(objects),
    scale = Math.min(2, 4096 / box.width, 4096 / box.height);
  if (!Number.isFinite(scale) || scale < 0.2) throw new Error('画布过大，请选择分区后重试。');
  const width = Math.ceil(box.width * scale),
    height = Math.ceil(box.height * scale);
  const canvas = createCanvas(width, height),
    context = canvas.getContext('2d');
  context.fillStyle = 'white';
  context.fillRect(0, 0, width, height);
  // Match SVG's default xMidYMid meet transform after bounded root sizing.
  const ratio = Math.min(width / box.width, height / box.height);
  const offsetX = (width - box.width * ratio) / 2 - box.x * ratio;
  const offsetY = (height - box.height * ratio) / 2 - box.y * ratio;
  let shapes = '';
  const flush = async () => {
    if (!shapes) return;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="${box.x} ${box.y} ${box.width} ${box.height}">${shapes.replaceAll('font-family="sans-serif"', `font-family="${escapeXml(fontFamily)}"`)}</svg>`;
    const source = await loadImage(Buffer.from(svg));
    context.drawImage(source, 0, 0, width, height);
    shapes = '';
  };
  // The pinned native SVG decoder omits embedded raster images. Compose them
  // at their original ordered position; retain the original renderer for text/shapes.
  // All image headers and the aggregate budget were checked before native decoding.
  for (const object of objects) {
    const image = images.get(object.id);
    if (image) {
      await flush();
      const decoded = await loadImage(image.bytes);
      if (decoded.width !== image.width || decoded.height !== image.height)
        throw new Error('白板图片尺寸无效。');
      const fit = Math.min(object.width / image.width, object.height / image.height);
      const imageWidth = image.width * fit,
        imageHeight = image.height * fit;
      context.drawImage(
        decoded,
        offsetX + (object.x + (object.width - imageWidth) / 2) * ratio,
        offsetY + (object.y + (object.height - imageHeight) / 2) * ratio,
        imageWidth * ratio,
        imageHeight * ratio
      );
      shapes += objectSvg({ ...object, kind: 'text' }, objects);
    } else shapes += objectSvg(object, objects);
  }
  await flush();
  const png = await canvas.encode('png');
  if (png.length > 12_000_000) throw new Error('白板图片超过处理容量。');
  return png;
}
