import fs from 'node:fs/promises';
const B = new URL('./', import.meta.url),
  R = new URL('../', B);
let d = await fs.readFile(new URL('../.pptx-build-v24/build-development-page.mjs', B), 'utf8');
d = d
  .replaceAll('Agent Dev Runtime', 'Agent Development Runtime')
  .replaceAll('Agent Run Runtime', 'Agent Execution Runtime');
const a = d.indexOf('const artifactLabels=');
const b = d.indexOf("text('产物契约标题'", a);
d =
  d.slice(0, a) +
  `const artifactLabels=['Agent','Skill','Plugin','Workflow'];
artifactLabels.forEach((v,i)=>card('产物 '+v,v,92+i*258,1060,243,95,'amber',33));
card('产物 UI 与应用','UI 与应用',92,1190,1017,105,'purple',35);
` +
  d.slice(b);
d = d.replace("'可复用组件与资源',92,1470,1017,80", "'候选产物',92,1470,1017,80");
d = d.replace(/card\('任务交付物'.*\ncard\('工作区交付'.*\n/, '');
d = d.replace("['组件与依赖','模型与技能']", "['模型与技能','组件与依赖']");
const c = d.indexOf("card('组件注册与版本管理'");
const e = d.indexOf("rect('操作系统适配'", c);
d =
  d.slice(0, c) +
  `rect('执行任务区域',1350,1190,725,360,C.blueHead,C.blueLine);
text('执行任务标题','执行任务',1370,1202,685,40,32,C.blue);
['研发调试','组件评测','应用执行'].forEach((v,i)=>card('执行任务 '+v,v,1370,1260+i*92,685,72,'blue',32));
rect('灵玑 Hub 与评测区域',2110,710,355,860,C.greenBg,C.greenLine);
text('灵玑 Hub 与评测标题','灵玑 Hub 与评测',2120,730,335,48,30,C.green);
text('内部组件发现标签','内部发现',2122,776,147,38,25,C.blue);
text('应用组件服务标签','应用服务',2298,776,147,38,25,C.blue);
rect('灵玑 Hub',2130,865,315,240,'#FFFFFF',C.greenLine);
text('灵玑 Hub 名称','灵玑 Hub',2140,875,295,45,35,C.green);
['Agent','Skill','Plugin','Workflow'].forEach((v,i)=>card('Hub 类型 '+v,v,2143+(i%2)*151,934+Math.floor(i/2)*52,138,44,'green',26,C.greenBg));
card('Hub 类型 GenUI','GenUI',2143,1038,289,48,'green',27,C.greenBg);
card('产物评测平台','产物评测平台',2130,1260,315,90,'green',31);
card('候选产物','候选产物',2130,1470,315,80,'green',32);
route('内部发现接口杆',[[2200,865],[2200,827]],C.blue,false,2.3);dot('内部发现接口',2200,819,8);
route('应用服务接口杆',[[2375,865],[2375,827]],C.blue,false,2.3);dot('应用组件服务接口',2375,819,8);

` +
  d.slice(e);
const f = d.indexOf("route('提交可复用产物'");
const g = d.indexOf("route('Hub 到通用应用'", f);
d =
  d.slice(0, f) +
  `route('提交候选产物',[[1109,1510],[1218,1510],[1218,1594],[2287.5,1594],[2287.5,1550]],C.green,true,2.8);
text('候选提交连线标签','提交候选',1140,1464,166,40,28,C.green,false,'#FFFFFF');
route('产物评测',[[2287.5,1470],[2287.5,1350]],C.green,true,2.8);
text('产物评测连线标签','提交评测',2303,1390,139,36,26,C.green,false,C.greenBg);
route('产物发布',[[2287.5,1260],[2287.5,1105]],C.green,true,2.8);
text('产物发布连线标签','通过后发布',2300,1165,150,42,25,C.green,false,C.greenBg);
route('组件发现到内部',[[2192,819],[2096,819],[2096,840],[2075,840]],C.blue,true,2.4);
` +
  d.slice(g);
d = d.replace("'技能服务',2212", "'组件服务',2212");
d = d.replace(/route\('任务交付到工作区'.*\ntext\('工作区交付标签'.*\n/, '');
const n = d.indexOf('s.speakerNotes.textFrame.setText(');
const nn = d.indexOf("await fs.writeFile(path.join(BUILD,'font-policy.json')", n);
d =
  d.slice(0, n) +
  `s.speakerNotes.textFrame.setText([
'用户于 2026-10-09 确认统一使用 Agent Development Runtime 和 Agent Execution Runtime。',
'当前研发产物限定为 Agent、Skill、Plugin、Workflow、UI 与应用。Agentic Created 表示产物由智能体实施研发，并不增加组件类型。',
'能力转化引擎属于 Agent Development Runtime，包含织语、开物等静态和动态编译能力。研发 Agent 基于灵玑 OS Harness，其实际研发执行、调试和评测由 Agent Execution Runtime 承载。',
'灵玑 Hub 统一管理 Agent、Skill、Plugin、Workflow、GenUI 等类别。候选产物经类型对应的评测后发布，再通过内部发现接口及面向整个通用应用层的应用服务接口提供使用。',
'UI 与应用是研发产物类别，GenUI 是当前 Hub 中对应界面能力的管理类别。完整应用可以组合多个类别，图中不将所有应用等同于单个 GenUI 组件。',
'统一 Hub 不要求统一包格式、验证器或装载方式。版本、依赖、来源、归属、权限需求与验证证据使用公共契约。已启动任务保留执行绑定，停用、撤销与操作权限仍须校验。',
'A2A 为智能体通信协议，MCP 用于工具和资源接入，ACP 指 Agent Communication Protocol。此页为设计，未声明实现状态。'
].join('\\n'));
` +
  d.slice(nn);
await fs.writeFile(new URL('build-development-page.mjs', B), d);
let svg = await fs.readFile(new URL('lingji-os-structure-v23.svg', R), 'utf8');
svg = svg
  .replaceAll('Skill Hub 与评测', '灵玑 Hub 与评测')
  .replaceAll('Skill 评测平台', '产物评测平台')
  .replaceAll('候选 Skill', '候选产物')
  .replaceAll('内部技能发现接口', '内部组件发现接口')
  .replaceAll('应用技能服务接口', '应用组件服务接口');
svg = svg.replace(
  /<g id="skill-hub"[\s\S]*?<\/g>/,
  `<g id="lingji-hub" data-box="2864,1150,760,204">
<rect x="2864" y="1150" width="760" height="204" rx="14" fill="#F5FAF7" stroke="#BED5C8" stroke-width="2"/>
<text x="3244" y="1208" font-size="40" font-weight="600" text-anchor="middle" fill="#407760">灵玑 Hub</text>
</g>
` +
    ['Agent', 'Skill', 'Plugin', 'Workflow', 'GenUI']
      .map(
        (v, i) =>
          `<g id="hub-type-${i}" data-box="${2877 + i * 147},1236,145,80"><rect x="${2877 + i * 147}" y="1236" width="145" height="80" rx="10" fill="white" stroke="#BED5C8" stroke-width="2"/><text x="${2949.5 + i * 147}" y="1287" font-size="30" font-weight="600" text-anchor="middle" fill="#21354D">${v}</text></g>`
      )
      .join('\n')
);
svg = svg
  .replaceAll('组件注册与发现', 'TEMP_DISCOVERY')
  .replaceAll('版本与依赖管理', '组件注册与发现')
  .replaceAll('TEMP_DISCOVERY', '版本与依赖管理');
svg = svg.replaceAll(
  'M3024,1080 H2798 V1364 H2712 Q2700,1342 2688,1364 H2632',
  'M3024,1080 H2798 V1168 H2712 Q2700,1146 2688,1168 H2632'
);
svg = svg.replace(
  /<desc id="desc">[\s\S]*?<\/desc>/,
  '<desc id="desc">灵玑 OS 向下管理资源，向上提供应用接口。灵玑 Hub 统一管理 Agent、Skill、Plugin、Workflow、GenUI，候选产物评测通过后发布。内部组件发现接口连接组件注册与发现，应用组件服务接口连接整个通用智能体应用层。开发与执行关系见第二页。</desc>'
);
await fs.writeFile(new URL('lingji-os-structure-v25.svg', R), svg);
let base = await fs.readFile(new URL('../.pptx-build-v23/build-native.mjs', B), 'utf8');
base = base
  .replaceAll('lingji-os-structure-v23.svg', 'lingji-os-structure-v25.svg')
  .replaceAll('candidate-ungrouped.pptx', 'first-page.pptx')
  .replaceAll('draft-preview.png', 'first-page.png')
  .replaceAll('native-manifest.json', 'first-page-manifest.json')
  .replaceAll('presentation.json', 'first-page.json');
base = base.replace(
  '操作系统适配目标为 Android、Linux、Windows、macOS。',
  '操作系统适配目标为 Android、Linux、Windows、macOS。灵玑 Hub 统一管理 Agent、Skill、Plugin、Workflow、GenUI。候选产物评测通过后发布。开发与执行职责见第二页。'
);
await fs.writeFile(new URL('build-overview.mjs', B), base);
let m = await fs.readFile(new URL('../.pptx-build-v24/merge-and-finalize.mjs', B), 'utf8');
m = m.replace(
  'const source=await JSZip.loadAsync(sourceBytes);',
  "const source=await JSZip.loadAsync(await fs.readFile(path.join(BUILD,'first-page.pptx')));"
);
m = m
  .replaceAll('灵玑OS-架构与Agentic研发-v24.pptx', '灵玑OS-开发执行与灵玑Hub-v25.pptx')
  .replaceAll(
    'lingji-os-agentic-creation-v24-preview.png',
    'lingji-os-development-execution-v25-preview.png'
  );
m = m.replace(
  "console.log('RENDERED',pp.slides.items.length);",
  "await fs.copyFile(path.join(renderDir,'slide-1.png'),path.join(ROOT,'lingji-os-structure-v25-preview.png'));\nconsole.log('RENDERED',pp.slides.items.length);"
);
await fs.writeFile(new URL('merge-and-finalize.mjs', B), m);
