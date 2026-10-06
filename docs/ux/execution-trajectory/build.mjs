import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

// This only renders the standalone UX document. It never builds or starts KeeCo.
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../../..');
const require = createRequire(import.meta.url);
const vizPath = process.argv[2];
if (!vizPath) throw new Error('Pass the absolute path to @viz-js/viz/dist/viz.cjs');
const { instance } = require(vizPath);
const viz = await instance();
const data = JSON.parse(fs.readFileSync(path.join(here, 'data.json'), 'utf8'));
const quote = (s) => JSON.stringify(String(s));
const statusLabel = { wired: '源码已接通', partial: '待完整验收', gap: '明确缺口' };
const base = `graph [rankdir=TB, bgcolor="transparent", pad="0.22", nodesep="0.34", ranksep="0.57", splines=polyline, outputorder=edgesfirst, fontname="sans-serif"];\nnode [shape=box, style="rounded,filled", color="#8da5bc", fillcolor="#f1f6fb", fontcolor="#182f43", fontname="sans-serif", fontsize=19, margin="0.2,0.15", penwidth=1.25];\nedge [fontname="sans-serif", fontsize=15, color="#687d8f", fontcolor="#42586a", arrowsize=0.75, penwidth=1.3];`;
const diagrams = {};
function render(key, dot) {
  // Graphviz's WASM font metrics do not contain the browser's Chinese font.
  // Reserve full-width CJK glyphs explicitly so labels never cross node borders.
  const fontSize = key === 'overview' ? 22 : 19;
  dot = dot.replace(/^(\w+) \[label=("(?:[^"\\]|\\.)*")([^\n]*?)\];/gm, (line, id, raw, attrs) => {
    if (/shape=circle/.test(attrs)) return line;
    const label = JSON.parse(raw).replaceAll('\\n', '\n');
    const width = Math.max(
      ...label
        .split('\n')
        .map(
          (s) =>
            [...s].reduce(
              (n, c) => n + (/[\u0000-\u00ff]/.test(c) ? (/[MW@]/.test(c) ? 0.85 : 0.59) : 1),
              0
            ) * fontSize
        )
    );
    const diamond = /shape=diamond/.test(attrs);
    const minimum = (width * (diamond ? 1.65 : 1) + 40) / 72;
    return `${id} [label=${raw}${attrs}, width=${minimum.toFixed(2)}];`;
  });
  fs.mkdirSync(path.join(here, 'dot'), { recursive: true });
  fs.writeFileSync(path.join(here, 'dot', key + '.dot'), dot + '\n');
  let svg = viz.renderString(dot, { format: 'svg', engine: 'dot' });
  svg = svg.slice(svg.indexOf('<svg')).replace(/<title>[^<]*<\/title>/g, '');
  const box = svg
    .match(/viewBox="([^"]+)"/)[1]
    .split(/\s+/)
    .map(Number);
  svg = svg
    .replace(/width="[^"]+" height="[^"]+"/, `width="${box[2]}" height="${box[3]}"`)
    .replace(
      '<svg ',
      `<svg role="img" aria-label="${key === 'overview' ? '任务执行总流程' : '模块 ' + key + ' 的详细流程'}" `
    );
  diagrams[key] = { svg, width: box[2], height: box[3] };
}

const main = `digraph overview { ${base}
node [fontsize=22, margin="0.25,0.18"];
start [label="用户发起任务", shape=oval, fillcolor="#fff", color="#536d7d"];
A [label="A  输入与一次发送\\nAgentInputComposer", URL="#group-A", target="_self"];
B [label="B  鉴权与幂等接纳\\nSessionService", URL="#group-B"];
C [label="C  固定能力与上下文\\n模型 · 技能 · 工具权限", URL="#group-C"];
D [label="D  认领并装配 Harness\\n账本 · 租约 · 围栏", URL="#group-D"];
resume [label="①", shape=circle, width=.44, fixedsize=true, fillcolor="#fff", URL="#group-E"];
E [label="E  请求组装与模型循环\\n真实流式输出 · 预算", URL="#group-E"];
decision [label="下一步？", shape=diamond, style=filled, fillcolor="#fff", width=1.6, height=.9];
F [label="F  准备工具调用\\n参数 · 授权 · 审批", URL="#group-F"];
G [label="G  按目标执行\\n内置 · 插件 · 隔离", URL="#group-G"];
receipt [label="持久化真实回执\\n结果进入下一步上下文", URL="#node-F11"];
again [label="①  回到模型循环", shape=oval, fillcolor="#fff", URL="#group-E"];
J [label="J  持久等待用户\\n审批 · 问题 · 控制", URL="#group-J"];
answer [label="重新校验权限\\n恢复原调用或合法续行", URL="#group-J"];
back [label="①  合法续行", shape=oval, fillcolor="#fff", URL="#group-E"];
L [label="L  依据真实回执结算\\n成功 / 失败 / 取消 / 未知", URL="#group-L"];
end [label="本轮结束\\n同一 Session 可继续", shape=oval, fillcolor="#fff", color="#536d7d"];
I [label="I  技能数据与版本\\n获取 → 固定 → 采用", URL="#group-I", fillcolor="#fff8ec", color="#c98326"];
H [label="H  按需使用长程能力\\nDSL · 子任务 · 目标", URL="#group-H", fillcolor="#fff8ec", color="#c98326"];
K [label="K  资源与交付\\nGenUI · 版本 · 验证", URL="#group-K", fillcolor="#fff8ec", color="#c98326"];
start -> A -> B;
B -> C [label="受理后；忙时先排队"];
C -> D -> resume -> E -> decision;
decision -> F [label="工具意图"];
F -> G [label="通过 / 已批准"];
G -> receipt -> again;
decision -> J [label="需要用户回应"];
J -> answer [label="收到有效回应"];
answer -> back;
decision -> L [label="最终输出 / 执行终止"];
L -> end;
I -> C [label="授权版本", style=dashed];
H -> D [label="同一账本", style=dashed];
G -> K [label="资源 / 界面工具", style=dashed];
{ rank=same; I; C; }
{ rank=same; H; D; }
{ rank=same; F; J; L; }
{ rank=same; G; answer; end; }
K -> receipt [style=invis];
}`;
const overview = main.replace(/^(\w+) \[(.*URL="#group-(\w)".*)\];/gm, (line, id, attrs, g) =>
  data.nodes.some((n) => n.group === g && n.status !== 'wired')
    ? `${id} [${attrs}, fillcolor="#fff8ec", color="#c98326"];`
    : line
);
render('overview', overview);

const decisions = new Set([
  'B04',
  'B06',
  'C10',
  'D04',
  'E08',
  'F02',
  'F03',
  'F06',
  'F12',
  'G06',
  'H03',
  'J12',
  'K07',
  'K10'
]);
const decisionLabels = {
  B04: '是否重复提交？',
  B06: '输入去往哪里？',
  C10: '绑定仍然有效？',
  D04: '哪种执行形态？',
  E08: '是否继续执行？',
  F02: '参数与授权通过？',
  F03: '是否需要审批？',
  F06: '派发到哪里？',
  F12: '外部效果确定？',
  G06: '执行器仍有效？',
  H03: '依赖已就绪？',
  J12: '原授权仍有效？',
  K07: '是哪类操作？',
  K10: '所有目标成功？'
};
const visibleBoundarySources = new Set([
  'D06',
  'E06',
  'E10',
  'F03',
  'F08',
  'F11',
  'G10',
  'I07',
  'I08',
  'J02',
  'J04',
  'H03',
  'H08',
  'H10'
]);
function wrap(text, limit = 17) {
  const lines = [];
  let line = '';
  let count = 0;
  for (const c of text) {
    const width = /[\u0000-\u00ff]/.test(c) ? 0.58 : 1;
    if (count + width > limit) {
      lines.push(line.trim());
      line = '';
      count = 0;
    }
    line += c;
    count += width;
  }
  if (line) lines.push(line.trim());
  return lines.join('\n');
}
for (const group of data.groups) {
  const nodes = data.nodes.filter((n) => n.group === group.id);
  const ids = new Set(nodes.map((n) => n.id));
  const internal = data.edges.filter((e) => ids.has(e.from) && ids.has(e.to));
  const statements = nodes.map((n) => {
    const orange = n.status !== 'wired';
    const label =
      wrap(n.id + '  ' + (decisionLabels[n.id] || n.title), 14) +
      (orange ? '\n' + statusLabel[n.status] : '');
    return `${n.id} [label=${quote(label)}, URL="#node-${n.id}", ${decisions.has(n.id) ? 'shape=diamond, style=filled, margin="0.14,0.08", ' : ''}fillcolor="${orange ? '#fff4df' : '#f1f6fb'}", color="${orange ? '#c98326' : '#8da5bc'}"${n.status === 'gap' ? ', penwidth=2' : ''}];`;
  });
  statements.push(
    ...internal.map(
      (e) =>
        `${e.from} -> ${e.to} [label=${quote(wrap(e.label || '', 13))}${e.kind === 'target' ? ', color="#c98326", style=dashed' : ''}${e.kind === 'event' ? ', style=dashed' : ''}];`
    )
  );
  const boundary = data.edges.filter(
    (e) =>
      ids.has(e.from) &&
      !ids.has(e.to) &&
      (decisions.has(e.from) || visibleBoundarySources.has(e.from))
  );
  const destinations = [...new Set(boundary.map((e) => e.to))];
  for (const id of destinations) {
    const n = data.nodes.find((n) => n.id === id);
    statements.push(
      `out_${id} [label=${quote(wrap(id + ' ' + n.title, 13))}, shape=invhouse, style="filled,dashed", fillcolor="${n.status === 'wired' ? '#ffffff' : '#fff4df'}", color="${n.status === 'wired' ? '#8da5bc' : '#c98326'}", URL="#node-${id}"];`
    );
  }
  statements.push(
    ...boundary.map(
      (e) =>
        `${e.from} -> out_${e.to} [label=${quote(wrap(e.label || '跨模块', 13))}, style=dashed];`
    )
  );
  // A disconnected node is a real parallel/lifecycle branch, never invent an execution edge.
  render(
    group.id,
    `digraph detail_${group.id} { ${base}\ngraph [pack=true, packmode="array_u2"];\n${statements.join('\n')}\n}`
  );
}
const template = fs.readFileSync(path.join(here, 'page.html'), 'utf8');
const json = JSON.stringify({ data, diagrams }).replaceAll('<', '\\u003c');
const inner = template.replace('__FLOW_DATA__', json);
const escapeAttr = (s) =>
  s
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
// Preserve a sandboxed document and a CSP. No external runtime or diagram CDN is needed.
const html = `<!doctype html>\n<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="referrer" content="no-referrer"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; frame-src 'self'; base-uri 'none'; form-action 'none'"><title>KeeCo · 任务执行流程</title><style>html,body{margin:0;width:100%;height:100%;overflow:hidden}iframe{display:block;width:100%;height:100%;border:0}@media print{html,body{height:auto;overflow:visible}iframe{height:30000px}}</style></head><body><iframe title="KeeCo 任务执行流程图" sandbox="allow-scripts" referrerpolicy="no-referrer" srcdoc="${escapeAttr(inner)}"></iframe></body></html>\n`;
const destination = path.join(root, 'public/ux/execution-trajectory.html');
fs.mkdirSync(path.dirname(destination), { recursive: true });
fs.writeFileSync(destination, html);
console.log(
  JSON.stringify({
    destination,
    bytes: Buffer.byteLength(html),
    snapshot: data.asOf,
    diagrams: Object.fromEntries(
      Object.entries(diagrams).map(([k, v]) => [k, { width: v.width, height: v.height }])
    )
  })
);
