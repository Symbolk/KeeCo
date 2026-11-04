import fs from 'node:fs/promises';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const root = new URL('./', import.meta.url);
const require = createRequire(
  '/Users/zhpeng/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/'
);
const { chromium } = require('playwright');
const W = 2400,
  H = 1450,
  p = [];
const ink = '#172E49';
const palette = {
  blue: ['#F2F6FC', '#A5BFDF', '#3267A6'],
  amber: ['#FFFAF0', '#DCC493', '#986519'],
  green: ['#F2F8F5', '#B2CDBE', '#396D58'],
  rose: ['#FCF3F4', '#D7B9C0', '#915367'],
  slate: ['#F5F7F9', '#BAC5D1', '#5D7186'],
  violet: ['#F7F4FB', '#C9BEDD', '#69558C']
};
const escape = (s) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
function text(x, y, s, size = 28, weight = 400, color = ink, anchor = 'middle') {
  p.push(
    `<text x="${x}" y="${y}" font-size="${size}" font-weight="${weight}" fill="${color}" text-anchor="${anchor}">${escape(s)}</text>`
  );
}
function rect(x, y, w, h, fill, stroke, extra = '') {
  p.push(
    `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="10" fill="${fill}" stroke="${stroke}" stroke-width="2" ${extra}/>`
  );
}
function card(id, x, y, w, h, title, lines, color) {
  const [fill, stroke] = palette[color];
  p.push(`<g id="${id}" data-box="${x},${y},${w},${h}">`);
  rect(x, y, w, h, fill, stroke);
  text(x + w / 2, y + 47, title, 31, 600);
  const start = lines.length === 1 ? y + 92 : y + 98;
  lines.forEach((line, i) => text(x + w / 2, start + i * 43, line, 26));
  p.push('</g>');
}
function arrow(x1, y1, x2, y2) {
  p.push(
    `<path d="M${x1},${y1} L${x2},${y2}" stroke="#396D58" stroke-width="3" fill="none" marker-end="url(#arrow)"/>`
  );
}
p.push(
  `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-labelledby="title desc"><title id="title">灵玑 OS 中间主体边界讨论图</title><desc id="desc">Harness 保留执行循环、上下文和恢复语义。接入接口连接公共系统服务。系统服务包括运行管理、模型访问、能力调用、执行环境、持久记忆和工作区产物，治理贯穿各项服务。平台扩展独立成组，包括知识检索、记忆经验提炼、存量业务系统能力转化以及候选技能到评测再到 Hub 的流程。底部为操作系统适配层。</desc><defs><marker id="arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M0,0 L10,5 L0,10 z" fill="#396D58"/></marker></defs><g font-family="PingFang SC, Noto Sans CJK SC, Microsoft YaHei, sans-serif">`
);
rect(0, 0, W, H, 'white', 'none');

rect(48, 32, 2304, 164, '#E4EEF9', '#3267A6');
text(233, 122, 'Agent Harness', 35, 600);
card(
  'harness-loop',
  426,
  50,
  616,
  128,
  '执行循环与任务策略',
  ['规划 · 工具选择 · 协作 · 验收'],
  'blue'
);
card(
  'harness-context',
  1066,
  50,
  616,
  128,
  '上下文与工作状态',
  ['Prompt · 压缩 · 记忆选择'],
  'blue'
);
card(
  'harness-recovery',
  1706,
  50,
  616,
  128,
  '框架检查点与恢复语义',
  ['步骤状态 · 续跑 · 业务重试'],
  'blue'
);

rect(48, 220, 2304, 82, '#F2F6FC', '#A5BFDF');
text(237, 272, 'Harness 接入接口', 30, 600, '#3267A6');
text(734, 272, '资源访问', 29);
text(1374, 272, '结果与事件', 29);
text(2014, 272, '运行控制适配', 29);

rect(32, 338, 2336, 968, '#FFFCF6', '#B07B29', 'stroke-dasharray="15 10"');
text(70, 393, '灵玑 OS', 38, 600, '#986519', 'start');
rect(64, 422, 1440, 722, 'white', '#DCC493');
text(784, 473, '公共系统服务', 34, 600, '#986519');
const core = [
  ['运行管理', ['实例 · 派发 · 定时唤醒', '状态回报 · 控制适配'], 'amber'],
  ['模型访问', ['连接 · 推理 · 计量', '许可范围 · 速率与配额'], 'amber'],
  ['能力调用', ['工具 · Skill 装载 · 连接', '受控执行 · 调用回执'], 'amber'],
  ['执行环境', ['沙箱 · 挂载 · 环境回收', '设备访问 · 网络约束'], 'slate'],
  ['持久记忆', ['条目 · 来源 · 版本 · 范围', '查询 · 更新 · 删除'], 'violet'],
  ['工作区与产物', ['文件 · 制品 · 引用', '版本 · 共享 · 保留'], 'violet']
];
core.forEach(([title, lines, color], i) =>
  card(
    `core-${i}`,
    92 + (i % 3) * 468,
    498 + Math.floor(i / 3) * 194,
    444,
    170,
    title,
    lines,
    color
  )
);
rect(92, 890, 1380, 226, '#FCF3F4', '#D7B9C0');
text(782, 934, '贯穿各服务的治理', 29, 600, '#915367');
[
  ['身份与空间', ['主体 · 归属']],
  ['授权与委托', ['资源范围 · 撤销']],
  ['凭据保护', ['托管 · 受控注入']],
  ['审计与限额', ['事实引用 · 额度执行']]
].forEach(([title, lines], i) =>
  card(`governance-${i}`, 110 + i * 342, 956, 318, 130, title, lines, 'rose')
);

rect(1540, 422, 796, 722, '#F2F8F5', '#B2CDBE');
text(1938, 473, '平台扩展', 34, 600, '#396D58');
card('retrieval', 1568, 498, 358, 132, '知识与检索', ['资料 · 索引 · 检索'], 'green');
card('distillation', 1950, 498, 358, 132, '记忆与经验提炼', ['来源材料 · 提炼策略'], 'green');
card(
  'conversion',
  1568,
  654,
  740,
  166,
  '能力转化 · 织语 / 开物',
  ['存量业务系统', '静态与动态编译 · Skill 封装'],
  'green'
);
rect(1568, 844, 740, 272, '#FFFFFF', '#B2CDBE');
text(1938, 893, 'Skill 评测与 Hub', 31, 600, '#396D58');
[
  ['候选 Skill', 1588],
  ['Skill 评测', 1842],
  ['Skill Hub', 2096]
].forEach(([name, x], i) => {
  rect(x, 932, 192, 88, '#F2F8F5', '#B2CDBE');
  text(x + 96, 987, name, 27, 600);
  if (i < 2) arrow(x + 204, 976, x + 240, 976);
});
text(1938, 1071, '发布版本 · 分发 · 撤回', 27);

rect(64, 1174, 2272, 96, '#F1F4F7', '#BAC5D1');
text(275, 1236, '操作系统适配层', 33, 600, '#5D7186');
text(1390, 1236, 'Android  ·  Linux  ·  Windows  ·  macOS  ·  iOS', 33);

rect(48, 1340, 2304, 82, '#E9EDF2', '#5D7186');
text(250, 1394, '传统 OS', 34, 600);
text(1435, 1394, '进程  ·  内存  ·  文件  ·  网络  ·  设备  ·  隔离机制', 31);
p.push('</g></svg>');
const svg = p.join('\n');
await fs.writeFile(new URL('lingji-os-boundary-review.svg', root), svg);
const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
  await page.setContent(
    '<!doctype html><meta charset="utf-8"><style>body{margin:0}svg{display:block}</style>' + svg
  );
  await page.evaluate(() => document.fonts.ready);
  const checks = await page.evaluate(() => {
    const texts = [...document.querySelectorAll('svg text')].map((t) => ({
      text: t.textContent,
      b: t.getBBox()
    }));
    const collisions = [];
    for (let i = 0; i < texts.length; i++)
      for (let j = i + 1; j < texts.length; j++) {
        const a = texts[i].b,
          b = texts[j].b;
        if (
          Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x) > 3 &&
          Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y) > 3
        )
          collisions.push([texts[i].text, texts[j].text]);
      }
    const overflows = [];
    for (const g of document.querySelectorAll('[data-box]')) {
      const [x, y, w, h] = g.dataset.box.split(',').map(Number);
      for (const t of g.querySelectorAll('text')) {
        const b = t.getBBox();
        if (b.x < x + 5 || b.x + b.width > x + w - 5 || b.y < y + 3 || b.y + b.height > y + h - 3)
          overflows.push({ id: g.id, text: t.textContent });
      }
    }
    return { textCount: texts.length, collisions, overflows };
  });
  await fs.writeFile(
    new URL('boundary-review-check.json', root),
    JSON.stringify(checks, null, 2) + '\n'
  );
  if (checks.collisions.length || checks.overflows.length) throw new Error(JSON.stringify(checks));
  await page.screenshot({
    path: fileURLToPath(new URL('lingji-os-boundary-review.png', root)),
    fullPage: true
  });
  console.log(JSON.stringify(checks));
} finally {
  await browser.close();
}
