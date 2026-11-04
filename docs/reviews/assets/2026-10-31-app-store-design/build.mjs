import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { scenarios, categories, catalogs } from './scenarios.mjs';
import { capabilityDomains, capabilityPermissions, providerCoverage } from './capabilities.mjs';
import { createThemePackageCssVars } from '../../../../src/client/shared/theme.ts';
const dir = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(dir, '../../../..');
const foundations = fs.readFileSync(
  path.join(root, 'src/client/components/basic/foundations.css'),
  'utf8'
);
const tokenBlock = foundations.slice(
  foundations.indexOf(':root {') + 8,
  foundations.indexOf('/* Legacy names;')
);
const tokens = tokenBlock.replace(/\/\*[\s\S]*?\*\//g, '').replace(/--tlaic-color-qr-[^;]+;/g, '');
const colors = (mode) =>
  Object.entries(createThemePackageCssVars('default', mode))
    .filter(([key]) => key.startsWith('--tlaic-color-') || key.startsWith('--tlaic-shadow-'))
    .map(([key, value]) => `${key}:${value};`)
    .join('\n');
const css =
  `:root {${tokens}\n${colors('light')}\n--keeco-shadow-modal:var(--tlaic-shadow-modal);--keeco-shadow-popup:var(--tlaic-shadow-popup);}\n[data-theme="dark"]{${colors('dark')}}\n[data-theme="light"]{${colors('light')}}\n` +
  fs.readFileSync(path.join(dir, 'atlas.css'), 'utf8');
const data = JSON.stringify({
  scenarios,
  categories,
  catalogs,
  capabilityDomains,
  capabilityPermissions,
  providerCoverage
}).replace(/</g, '\\u003c');
const script = (
  fs.readFileSync(path.join(dir, 'capability-views.js'), 'utf8') +
  '\n' +
  fs.readFileSync(path.join(dir, 'views.js'), 'utf8')
).replaceAll(
  '@@PREVIEW_CALENDAR@@',
  'data:image/png;base64,' +
    fs.readFileSync(path.join(dir, 'previews/calendar.png')).toString('base64')
);
const html = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>KeeCo 应用商店前置设计图纸</title><style>${css}</style></head><body><header class="atlas-head"><div class="flex"><span class="atlas-brand">KeeCo · 商店前置图纸</span><span class="pill">${scenarios.length} 个场景</span></div><div class="flex"><span class="small muted">设计示例 · 无真实调用 · 待确认项已标注</span><a class="action outline" href="../../../../output/pdf/keeco-app-store-design-atlas.pdf">PDF 图纸册</a></div></header><div class="atlas-layout"><aside class="atlas-index"><input id="scene-search" aria-label="搜索图纸" placeholder="搜索场景、状态或图号"><nav id="scene-list" aria-label="图纸目录"></nav></aside><main class="atlas-main"><div class="atlas-toolbar"><h1 id="scene-title"></h1><div class="actions"><select id="size-select" aria-label="画板尺寸"><option value="desktop">桌面 1280</option><option value="tablet">平板 834</option><option value="mobile">手机 390</option></select><select id="theme-select" aria-label="画板主题"><option value="light">亮色</option><option value="dark">暗色</option></select><button id="prev" class="action outline" aria-label="上一张">←</button><span id="scene-count" class="small muted"></span><button id="next" class="action outline" aria-label="下一张">→</button></div></div><div class="viewport-wrap" id="viewport-wrap"><div class="viewport" id="viewport"></div></div><div id="notes" class="atlas-notes"></div></main></div><div id="print-root" class="print-root"></div><script>const ATLAS_DATA=${data};\n${script}</script></body></html>`;
fs.writeFileSync(path.join(dir, 'index.html'), html);
fs.writeFileSync(path.join(dir, 'scene-manifest.json'), JSON.stringify(scenarios, null, 2));
const counts = {};
for (const s of scenarios) counts[s.group] = (counts[s.group] || 0) + 1;
const matrix =
  '# 应用商店前置图纸\n\n共 ' +
  scenarios.length +
  ' 张。当前范围：浏览、详情、发布与扫描、安装、应用信息、配置、应用自身授权与安装生命周期。\n\n智能体使用应用由装配系统实现，本册不绘制使用契约、智能体委托、会话授权、执行与追溯。七类目录仍保留；打开／运行仅演示交接，不连接真实业务。\n\n入口：[交互图纸册](index.html)。PDF 位于项目 output/pdf/keeco-app-store-design-atlas.pdf。\n\n| 图号 | 场景 | 依据 | 核对点 |\n| --- | --- | --- | --- |\n' +
  scenarios
    .map(
      (s) =>
        '| [' +
        s.id +
        '](index.html#' +
        s.id +
        ') | ' +
        s.title +
        ' | ' +
        s.ref +
        ' | ' +
        s.note +
        ' |'
    )
    .join('\n') +
  '\n\n## 主路径\n\n1. U01 → U02 → S47 → S48 → U04 → U05 / U06：发现、安装和应用自身管理。\n2. V01 → V07 → V08 → V09 → V05：受信发布、市场可见、安装与就绪。\n3. V02 / V03 / V04：外部来源扫描中、通过与阻断。\n4. S21 → S92 → S93：外部账号授权及撤销；E01 → E02 → E07：按领域与身份申请；E15 → E16 → E10：选择资源并显式启用来源；S56 → S57 → S89：卸载与清理。\n\n## 边界\n\n图纸仅作设计评审，不代表实际安装、扫描、授权或业务运行已验证。默认版本策略等未确认提案保留。参考以桌面为主，手机详情尚未完成实机观察。图标为设计示意，正式产品采用受信发布素材。\n';
const productReview =
  '\n## 产品体验细化\n\n目录统一行式识别、状态与轻操作；浏览／已安装与标题同排。外部应用先呈现领域与系统去向；安装后按调用身份、操作和资源范围管理。飞书不再仅作为日程来源；未提供的领域与已支持能力分开。手机详情主动作固定在底部。\n\n图纸支持搜索与来源／安装状态筛选、无结果清除、返回后恢复查询／滚动／焦点、预览切换与安装取消恢复；新增增量授权选择、资源草稿取消／保存及来源显式开启。E01–E16 展开多领域关系，E12 对比不同提供方。验证见 [领域权限路径检查](capability-verification.json)、 [产品路径检查](product-verification.json) 与 [全场景检查](verification.json)，仅为图纸演示，不代表业务实现。\n';
fs.writeFileSync(
  path.join(dir, 'README.md'),
  matrix.replace('\n## 边界', productReview + '\n## 边界')
);
console.log(
  JSON.stringify({
    scenarios: scenarios.length,
    groups: counts,
    htmlBytes: Buffer.byteLength(html)
  })
);
