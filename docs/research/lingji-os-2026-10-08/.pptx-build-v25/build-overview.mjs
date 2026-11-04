import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { Presentation, PresentationFile } from '@oai/artifact-tool';
import { GlobalFonts } from '@napi-rs/canvas';

const BUILD = fileURLToPath(new URL('./', import.meta.url));
const ROOT = path.dirname(BUILD.slice(0, -1));
const SCALE = 2 / 3,
  SW = 3840 * SCALE,
  SH = 2784 * SCALE;
const fonts = GlobalFonts.families.map((f) => f.family);
const FONT =
  fonts.find((f) => f === 'Hiragino Sans GB') ??
  fonts.find((f) => f === 'Heiti TC') ??
  'Arial Unicode MS';
const fontPolicy = { basis: 'design', families: [FONT] };
await fs.writeFile(path.join(BUILD, 'font-policy.json'), JSON.stringify(fontPolicy));
console.log('FONT', FONT);
const svg = await fs.readFile(path.join(ROOT, 'lingji-os-structure-v25.svg'), 'utf8');
const browser = await chromium.launch({ headless: true });
let elements;
try {
  const page = await browser.newPage({ viewport: { width: 3840, height: 2784 } });
  await page.setContent(svg);
  await page.evaluate(() => document.fonts.ready);
  elements = await page.evaluate(() =>
    [...document.querySelectorAll('svg rect,svg circle,svg path,svg text')]
      .filter((e) => !e.closest('defs'))
      .map((e, index) => {
        const b = e.getBBox(),
          m = e.getCTM(),
          style = getComputedStyle(e),
          g = e.closest('[data-box]');
        return {
          index,
          tag: e.tagName,
          text: e.textContent,
          attrs: Object.fromEntries([...e.attributes].map((a) => [a.name, a.value])),
          bbox: [b.x, b.y, b.width, b.height],
          matrix: [m.a, m.b, m.c, m.d, m.e, m.f],
          style: {
            fill: style.fill,
            stroke: style.stroke,
            strokeWidth: parseFloat(style.strokeWidth),
            fontSize: parseFloat(style.fontSize),
            fontWeight: style.fontWeight,
            textAnchor: style.textAnchor,
            dash: style.strokeDasharray
          },
          group: g?.id ?? null,
          groupBox: g?.dataset.box?.split(',').map(Number) ?? null,
          icon: Boolean(e.closest('g[stroke-linecap]'))
        };
      })
  );
} finally {
  await browser.close();
}
await fs.writeFile(path.join(BUILD, 'source-elements.json'), JSON.stringify(elements, null, 2));
const p = Presentation.create({ slideSize: { width: SW, height: SH } });
const slide = p.slides.add();
slide.background.fill = '#FFFFFF';
const manifest = [],
  native = new Map(),
  anchors = new Map();
function color(x) {
  if (!x || x === 'none') return 'none';
  const c = x.match(/^rgba?\((\d+),\s*(\d+),\s*(\d+)/);
  return c
    ? '#' +
        c
          .slice(1)
          .map((n) => Number(n).toString(16).padStart(2, '0'))
          .join('')
    : x;
}
function xy(e, x, y) {
  const [a, b, c, d, tx, ty] = e.matrix;
  return { x: (a * x + c * y + tx) * SCALE, y: (b * x + d * y + ty) * SCALE };
}
function register(shape, e, suffix, extra = {}) {
  manifest.push({
    id: shape.id,
    name: shape.name,
    sourceIndex: e.index,
    group: e.group,
    groupBox: e.groupBox?.map((v) => v * SCALE),
    kind: suffix,
    ...extra
  });
  return shape;
}
function stroke(e) {
  return {
    fill: color(e.style.stroke),
    width: e.style.strokeWidth * SCALE,
    style: e.style.dash && e.style.dash !== 'none' ? 'dashed' : 'solid'
  };
}
function addShape(e, geometry, pos, fill, ln, extra = {}) {
  return register(
    slide.shapes.add({
      name: `${e.group ?? 'diagram'}::${e.tag}::${e.index}`,
      geometry,
      position: pos,
      fill,
      line: ln,
      ...extra
    }),
    e,
    geometry
  );
}
function nativeText(e) {
  const [bx, by, bw, bh] = e.bbox,
    fs = e.style.fontSize * SCALE;
  const center = xy(e, bx + bw / 2, by + bh / 2),
    rot = (Math.atan2(e.matrix[1], e.matrix[0]) * 180) / Math.PI;
  let width = (bw + 16) * SCALE,
    height = Math.max(bh * SCALE, fs * 1.55);
  if (e.groupBox && Math.abs(rot) < 1 && e.style.textAnchor === 'middle')
    width = Math.max(width, (e.groupBox[2] - 20) * SCALE);
  const sh = addShape(
    e,
    'textbox',
    { left: center.x - width / 2, top: center.y - height / 2, width, height, rotation: rot },
    'none',
    { fill: 'none', width: 0 }
  );
  sh.text = e.text;
  sh.text.style = {
    typeface: FONT,
    fontSize: fs,
    bold: Number(e.style.fontWeight) >= 600,
    color: color(e.style.fill),
    alignment: 'center',
    verticalAlignment: 'middle',
    autoFit: 'none',
    wrap: 'none',
    insets: { left: 0, right: 0, top: 0, bottom: 0 }
  };
  return sh;
}
function parsePath(d) {
  const ts = d.match(/[a-zA-Z]|[-+]?(?:\d*\.\d+|\d+\.?\d*)(?:[eE][-+]?\d+)?/g) ?? [];
  const cmds = [];
  let i = 0,
    c = '',
    x = 0,
    y = 0,
    sx = 0,
    sy = 0;
  const n = () => Number(ts[i++]);
  while (i < ts.length) {
    if (/^[a-zA-Z]$/.test(ts[i])) c = ts[i++];
    const rel = c === c.toLowerCase();
    let nx, ny;
    if (c.toUpperCase() === 'M' || c.toUpperCase() === 'L') {
      nx = n();
      ny = n();
      if (rel) {
        nx += x;
        ny += y;
      }
      const type = c.toUpperCase();
      cmds.push({ type, x: nx, y: ny });
      x = nx;
      y = ny;
      if (type === 'M') {
        sx = x;
        sy = y;
        c = rel ? 'l' : 'L';
      }
    } else if (c.toUpperCase() === 'H') {
      nx = n() + (rel ? x : 0);
      cmds.push({ type: 'L', x: nx, y });
      x = nx;
    } else if (c.toUpperCase() === 'V') {
      ny = n() + (rel ? y : 0);
      cmds.push({ type: 'L', x, y: ny });
      y = ny;
    } else if (c.toUpperCase() === 'Q') {
      let cx = n(),
        cy = n();
      nx = n();
      ny = n();
      if (rel) {
        cx += x;
        cy += y;
        nx += x;
        ny += y;
      }
      cmds.push({ type: 'Q', cx, cy, x: nx, y: ny });
      x = nx;
      y = ny;
    } else if (c.toUpperCase() === 'Z') {
      cmds.push({ type: 'Z', x: sx, y: sy });
      x = sx;
      y = sy;
      c = '';
    } else throw new Error('Unsupported path command ' + c);
  }
  return cmds;
}
function polygon(
  e,
  points,
  closed = false,
  ln = stroke(e),
  fill = color(e.style.fill),
  suffix = 'freeform'
) {
  const xs = points.map((q) => q.x),
    ys = points.map((q) => q.y),
    left = Math.min(...xs),
    top = Math.min(...ys),
    width = Math.max(0.02, Math.max(...xs) - left),
    height = Math.max(0.02, Math.max(...ys) - top);
  const commands = points.map((q, i) => ({
    [i ? 'lineTo' : 'moveTo']: { x: q.x - left, y: q.y - top }
  }));
  if (closed) commands.push({ close: {} });
  return register(
    slide.shapes.add({
      name: `${e.group ?? 'diagram'}::${suffix}::${e.index}::${manifest.length}`,
      geometry: 'custom',
      position: { left, top, width, height },
      customPaths: [{ width, height, commands }],
      line: ln,
      fill
    }),
    e,
    suffix
  );
}
function atPoint(point) {
  const key = point.x.toFixed(4) + ',' + point.y.toFixed(4);
  if (anchors.has(key)) return anchors.get(key);
  for (const info of native.values()) {
    const { pos, shape } = info;
    for (const [side, pt] of Object.entries({
      top: { x: pos.left + pos.width / 2, y: pos.top },
      bottom: { x: pos.left + pos.width / 2, y: pos.top + pos.height },
      left: { x: pos.left, y: pos.top + pos.height / 2 },
      right: { x: pos.left + pos.width, y: pos.top + pos.height / 2 }
    }))
      if (Math.hypot(pt.x - point.x, pt.y - point.y) < 0.03) return { shape, side };
  }
  const shape = slide.shapes.add({
    name: `route-anchor::${key}`,
    geometry: 'ellipse',
    position: { left: point.x - 0.015, top: point.y - 0.015, width: 0.03, height: 0.03 },
    fill: 'none',
    line: { fill: 'none', width: 0 }
  });
  const entry = { shape, side: 'right' };
  anchors.set(key, entry);
  return entry;
}
function connector(e, a, b, arrow = false, suffix = 'connector') {
  if (Math.hypot(a.x - b.x, a.y - b.y) < 0.02) return;
  const from = atPoint(a),
    to = atPoint(b);
  const sh = slide.shapes.connect(from.shape, to.shape, {
    kind: 'straight',
    fromSide: from.side,
    toSide: to.side,
    line: stroke(e),
    ...(arrow ? { tail: { type: 'triangle', width: 'med', length: 'med' } } : {})
  });
  sh.bringToFront();
  return register(sh, e, suffix, { start: a, end: b, arrow });
}
// Preserve the SVG draw order. Each drawing element becomes a native slide object.
for (const e of elements) {
  if (e.tag === 'text') {
    nativeText(e);
    continue;
  }
  if (e.tag === 'rect' || e.tag === 'circle') {
    const [x, y, w, h] = e.bbox,
      tl = xy(e, x, y);
    const pos = { left: tl.x, top: tl.y, width: w * SCALE, height: h * SCALE };
    const shape = addShape(
      e,
      e.tag === 'circle' ? 'ellipse' : 'rect',
      pos,
      color(e.style.fill),
      stroke(e),
      e.tag === 'rect' ? { borderRadius: Number(e.attrs.rx ?? 0) * SCALE } : {}
    );
    native.set(e.index, { shape, pos, e });
    continue;
  }
  const cmds = parsePath(e.attrs.d);
  let points = [],
    last = null;
  const isBoundary = cmds.some((c) => c.type === 'Z');
  const isIcon = e.icon;
  const marker = Boolean(e.attrs['marker-end']);
  let finalLine = -1;
  for (let i = 0; i < cmds.length; i++)
    if (cmds[i].type === 'L' || cmds[i].type === 'Q') finalLine = i;
  for (let i = 0; i < cmds.length; i++) {
    const c = cmds[i],
      target = xy(e, c.x, c.y);
    if (c.type === 'M') {
      if (points.length) polygon(e, points, false);
      points = [target];
      last = target;
      continue;
    }
    if (c.type === 'Z') {
      polygon(e, points, true);
      points = [];
      last = target;
      continue;
    }
    if (c.type === 'Q') {
      const cp = xy(e, c.cx, c.cy),
        curve = [last];
      for (let k = 1; k <= 16; k++) {
        const t = k / 16,
          u = 1 - t;
        curve.push({
          x: u * u * last.x + 2 * u * t * cp.x + t * t * target.x,
          y: u * u * last.y + 2 * u * t * cp.y + t * t * target.y
        });
      }
      if (isBoundary || isIcon) points.push(...curve.slice(1));
      else polygon(e, curve, false, stroke(e), 'none', 'curve');
    } else if (isBoundary || isIcon) points.push(target);
    else connector(e, last, target, marker && i === finalLine);
    last = target;
  }
  if ((isIcon || isBoundary) && points.length > 1) polygon(e, points, false);
}
slide.speakerNotes.textFrame.setText(
  '灵玑 OS 向下管理资源，向上提供应用接口。操作系统适配目标为 Android、Linux、Windows、macOS。灵玑 Hub 统一管理 Agent、Skill、Plugin、Workflow、GenUI。候选产物评测通过后发布。开发与执行职责见第二页。'
);
await fs.writeFile(path.join(BUILD, 'first-page-manifest.json'), JSON.stringify(manifest, null, 2));
await fs.writeFile(path.join(BUILD, 'first-page.json'), JSON.stringify(p.toProto()));
await (await PresentationFile.exportPptx(p)).save(path.join(BUILD, 'first-page.pptx'));
console.log(
  JSON.stringify({
    objects: manifest.length,
    connectors: manifest.filter((x) => x.kind === 'connector').length,
    anchors: anchors.size,
    slideSize: [SW, SH]
  })
);
const preview = await p.export({ slide, format: 'png', scale: 0.75 });
await fs.writeFile(path.join(BUILD, 'first-page.png'), new Uint8Array(await preview.arrayBuffer()));
await fs.writeFile(
  path.join(BUILD, 'draft.layout.json'),
  await (await slide.export({ format: 'layout' })).text()
);
