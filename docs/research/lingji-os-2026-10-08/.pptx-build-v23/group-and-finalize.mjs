import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import JSZip from 'jszip';
import { chromium } from 'playwright';
const BUILD = fileURLToPath(new URL('./', import.meta.url));
const ROOT = path.dirname(BUILD.slice(0, -1));
const SKILL =
  '/Users/zhpeng/.codex/plugins/cache/openai-primary-runtime/presentations/26.909.12148/skills/presentations';
const zip = await JSZip.loadAsync(await fs.readFile(path.join(BUILD, 'candidate-ungrouped.pptx')));
const xml = await zip.file('ppt/slides/slide1.xml').async('string');
const manifest = JSON.parse(await fs.readFile(path.join(BUILD, 'native-manifest.json'), 'utf8'));
const browser = await chromium.launch({ headless: true });
let result;
try {
  const page = await browser.newPage();
  result = await page.evaluate(
    ({ xml, manifest }) => {
      const P = 'http://schemas.openxmlformats.org/presentationml/2006/main',
        A = 'http://schemas.openxmlformats.org/drawingml/2006/main';
      const doc = new DOMParser().parseFromString(xml, 'application/xml');
      if (doc.querySelector('parsererror')) throw new Error('Invalid XML');
      const tree = doc.getElementsByTagNameNS(P, 'spTree')[0];
      const allIds = [...doc.getElementsByTagNameNS(P, 'cNvPr')].map((e) =>
        Number(e.getAttribute('id'))
      );
      let nextId = Math.max(...allIds) + 1;
      for (const e of doc.getElementsByTagNameNS(A, 'spLocks')) e.removeAttribute('noGrp');
      const make = (ns, name, attrs = {}) => {
        const e = doc.createElementNS(ns, name);
        for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
        return e;
      };
      const groups = new Map();
      for (const m of manifest)
        if (m.group && m.name) {
          const g = groups.get(m.group) ?? { names: [], box: m.groupBox };
          g.names.push(m.name);
          groups.set(m.group, g);
        }
      const groupNames = [];
      for (const [name, info] of groups) {
        const members = [...tree.children].filter((n) =>
          info.names.includes(n.getElementsByTagNameNS(P, 'cNvPr')[0]?.getAttribute('name'))
        );
        if (members.length < 2) continue;
        const group = make(P, 'p:grpSp'),
          nv = make(P, 'p:nvGrpSpPr');
        nv.append(
          make(P, 'p:cNvPr', { id: nextId++, name: '卡片组合 · ' + name }),
          make(P, 'p:cNvGrpSpPr'),
          make(P, 'p:nvPr')
        );
        group.append(nv);
        const gp = make(P, 'p:grpSpPr'),
          xf = make(A, 'a:xfrm');
        const [x, y, w, h] = info.box.map((v) => Math.round(v * 9525));
        xf.append(
          make(A, 'a:off', { x, y }),
          make(A, 'a:ext', { cx: w, cy: h }),
          make(A, 'a:chOff', { x, y }),
          make(A, 'a:chExt', { cx: w, cy: h })
        );
        gp.append(xf);
        group.append(gp);
        tree.insertBefore(group, members[0]);
        members.forEach((n) => group.append(n));
        groupNames.push(name);
      }
      const connectors = [...doc.getElementsByTagNameNS(P, 'cxnSp')];
      connectors.forEach((n, i) =>
        n.getElementsByTagNameNS(P, 'cNvPr')[0].setAttribute('name', '连接线 ' + (i + 1))
      );
      const texts = [...doc.getElementsByTagNameNS(A, 't')].map((e) => e.textContent);
      const ids = new Set(
        [...doc.getElementsByTagNameNS(P, 'cNvPr')].map((e) => e.getAttribute('id'))
      );
      const missing = [
        ...doc.getElementsByTagNameNS(A, 'stCxn'),
        ...doc.getElementsByTagNameNS(A, 'endCxn')
      ]
        .filter((e) => !ids.has(e.getAttribute('id')))
        .map((e) => e.getAttribute('id'));
      if (missing.length) throw new Error('Dangling connectors ' + missing);
      return {
        xml: new XMLSerializer().serializeToString(doc),
        groups: groupNames.length,
        connectors: connectors.length,
        texts,
        nativeShapeCount: doc.getElementsByTagNameNS(P, 'sp').length,
        pictures: doc.getElementsByTagNameNS(P, 'pic').length
      };
    },
    { xml, manifest }
  );
} finally {
  await browser.close();
}
const expected = JSON.parse(await fs.readFile(path.join(BUILD, 'source-elements.json'), 'utf8'))
  .filter((e) => e.tag === 'text')
  .map((e) => e.text)
  .sort();
if (JSON.stringify(expected) !== JSON.stringify([...result.texts].sort()))
  throw new Error('Text content mismatch');
if (result.pictures !== 0 || result.connectors < 30 || result.groups < 70)
  throw new Error('Native-editability check failed');
zip.file('ppt/slides/slide1.xml', result.xml);
const candidatePath = path.join(BUILD, 'candidate-grouped.pptx');
await fs.writeFile(candidatePath, await zip.generateAsync({ type: 'nodebuffer' }));
await fs.writeFile(
  path.join(BUILD, 'editability-check.json'),
  JSON.stringify(
    {
      ...result,
      xml: undefined,
      texts: undefined,
      textCount: expected.length,
      contentMatches: true
    },
    null,
    2
  )
);
console.log(
  'NATIVE',
  JSON.stringify({
    groups: result.groups,
    connectors: result.connectors,
    shapes: result.nativeShapeCount,
    texts: expected.length,
    images: result.pictures
  })
);
const { finalizePresentation } = await import(
  pathToFileURL(path.join(SKILL, 'container_tools/artifact_tool_utils.mjs')).href
);
const finalPath = path.join(ROOT, 'pptx', '灵玑OS-架构图-v23.pptx');
const checked = await finalizePresentation({
  workspaceDir: ROOT,
  candidatePath,
  finalPath,
  pythonExecutable:
    '/Users/zhpeng/.cache/codex-runtimes/codex-primary-runtime/dependencies/python/bin/python3',
  integrityValidatorPath: path.join(
    SKILL,
    'container_tools/inspect_presentation_package_integrity.py'
  ),
  layoutValidatorPath: path.join(SKILL, 'container_tools/inspect_presentation_layout_geometry.py'),
  layoutArgs: [
    '--expected-slide-size-emu',
    '24384000,17678400',
    '--validate-bullet-geometry',
    '--validate-heading-fit'
  ],
  explicitTotalSlideCount: 1,
  requiredNativeTableOwnerSlides: [],
  requiredNativeChartOwnerSlides: [],
  fontPolicy: JSON.parse(await fs.readFile(path.join(BUILD, 'font-policy.json'), 'utf8')),
  verifyArtifactToolImport: true,
  receiptPath: path.join(BUILD, 'final.validation.json')
});
console.log('FINAL', JSON.stringify(checked));
