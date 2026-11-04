import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
const require = createRequire(import.meta.url),
  ts = require('typescript'),
  React = require('react'),
  { renderToStaticMarkup } = require('react-dom/server'),
  icons = require('lucide-react');
const root = fileURLToPath(new URL('../', import.meta.url));
const artifact = path.join(root, 'docs/design/unified-application-system');
// Historical prototype only. The current /ux uses the live React application.
const htmlPath = path.join(artifact, 'archived-prototype.html');
let html = fs.readFileSync(htmlPath, 'utf8');
const catalog = JSON.parse(
  html.match(/<script id="catalog" type="application\/json">([\s\S]*?)<\/script>/)[1]
);
const A = 'src/client/app/',
  T = 'src/client/admin/pages/tenant/',
  P = 'src/client/admin/pages/center/';
const pending = 'src/client/admin/pages/EnterpriseCapabilityPendingPage.tsx';
const pages = {
  'platform.tenants': [P + 'TenantsPage.tsx'],
  'platform.ai-resources': [P + 'ModelSpecsPage.tsx'],
  'platform.login-hosts': [P + 'LoginHostsPage.tsx'],
  'platform.audit': [pending],
  'platform.branding': [P + 'BrandingPage.tsx'],
  'tenant.overview': [T + 'OverviewPage.tsx'],
  'tenant.models-and-providers': [
    T + 'ProvidersPage.tsx',
    T + 'ModelsPage.tsx',
    T + 'SpeechRecognitionPage.tsx',
    T + 'GatewaySecurityPolicyPage.tsx',
    T + 'GatewayRequestTracesPage.tsx'
  ],
  'tenant.tags': [T + 'TagsPage.tsx'],
  'tenant.agent-apps': [
    T + 'AgentCenterPage.tsx',
    T + 'agents/WorkflowListPage.tsx',
    T + 'agents/AgentObservabilityPage.tsx',
    T + 'PluginsPage.tsx',
    T + 'SkillsPage.tsx',
    T + 'WebSearchPolicyPage.tsx'
  ],
  'tenant.organization': [
    T + 'UserManagementPage.tsx',
    T + 'LoginEventsPage.tsx',
    pending,
    T + 'TeamsPage.tsx',
    T + 'EnterpriseIntegrationPage.tsx'
  ],
  'tenant.cost-governance': [T + 'UsagePage.tsx', pending],
  'tenant.audit': [pending],
  'personal.center': [A + 'pages/ProfilePage.tsx']
};
const workSources = {
  files: A + 'pages/FilesPage.tsx',
  knowledge: A + 'pages/knowledge/KnowledgeHubPage.tsx',
  memory: A + 'pages/memory/MemoryWorkbenchPage.tsx',
  agents: A + 'pages/AppStorePage.tsx',
  matters: A + 'pages/MattersPage.tsx',
  market: A + 'pages/AppStorePage.tsx',
  collaboration: A + 'pages/CollaborationAgentPage.tsx',
  automation: A + 'pages/AutomationPage.tsx',
  conversion: A + 'pages/AssetConversionPage.tsx',
  settings: A + 'shells/CollaborationDefaultsSettings.tsx',
  notifications: A + 'pages/NotificationsPage.tsx'
};
const names = {
  files: 'Folder',
  knowledge: 'BookOpen',
  memory: 'Brain',
  agents: 'Bot',
  matters: 'ListTodo',
  market: 'Store',
  collaboration: 'Sparkles',
  automation: 'CalendarClock',
  conversion: 'Workflow',
  settings: 'Settings2',
  notifications: 'Bell'
};
const colors = {
  files: 'blue',
  knowledge: 'violet',
  memory: 'pink',
  agents: 'cyan',
  matters: 'green',
  market: 'purple',
  collaboration: 'violet',
  automation: 'green',
  conversion: 'blue',
  settings: 'slate',
  notifications: 'blue'
};
const workPaths = {
  files: '/files',
  knowledge: '/knowledge',
  memory: '/memory/personal',
  agents: '/market/agents',
  matters: '/matters',
  market: '/market/plugins',
  collaboration: '/agent',
  automation: '/automations',
  conversion: '/?purpose=conversion',
  settings: '/settings',
  notifications: '/notifications'
};
const module = { exports: {} };
new Function(
  'require',
  'exports',
  ts.transpileModule(
    fs.readFileSync(path.join(root, 'src/client/shared/menu/registry.ts'), 'utf8'),
    { compilerOptions: { module: ts.ModuleKind.CommonJS } }
  ).outputText
)(require, module.exports);
const registry = module.exports.menuApplications;
const rePages = {
  knowledge: [
    ['我的知识库', '/knowledge?scope=self&layout=grid'],
    ['团队知识库', '/knowledge?scope=tenant&layout=grid']
  ],
  memory: [
    ['个人公开记忆', '/memory/personal?section=text'],
    ['隐私记忆', '/memory/personal?section=private'],
    ['所属团队记忆', '/memory/personal?section=team'],
    ['全局记忆', '/memory/personal?section=tenant']
  ],
  automation: [
    ['全部任务', '/automations?filter=all'],
    ['已开启', '/automations?filter=enabled'],
    ['已暂停', '/automations?filter=paused'],
    ['运行记录', '/automations?filter=runs']
  ],
  files: [
    ['个人空间', '/files?section=self'],
    ['团队空间', '/files?section=tenant'],
    ['工作成果', '/files?section=results']
  ],
  settings: [
    ['主页', 'overview'],
    ['外观', 'appearance'],
    ['协作', 'collaboration'],
    ['渠道绑定', 'channels'],
    ['账号与安全', 'account'],
    ['关于', 'about']
  ].map(([a, b]) => [a, '/settings?section=' + b]),
  collaboration: [['与 KeeCo 协作', '/agent']],
  conversion: [['能力转化', '/?purpose=conversion']],
  agents: [['智能体', '/market/agents']],
  matters: [['协作任务', '/matters']],
  notifications: [['通知中心', '/notifications']],
  market: [
    ['探索能力', '/market?view=explore'],
    ['插件', '/market/plugins'],
    ['技能', '/market/skills'],
    ['智能体', '/market/agents'],
    ['模型', '/market/models'],
    ['工作流', '/market/workflows']
  ]
};
const evidence = [];
function sourceInfo(file) {
  const text = fs.readFileSync(path.join(root, file), 'utf8');
  const labels = [
    ...text.matchAll(/(?:title|label|placeholder|emptyDescription)(?:=|:)\s*["']([^"'\n]+)["']/g)
  ]
    .map((m) => m[1])
    .filter((v) => /[\u4e00-\u9fff]/.test(v));
  return {
    source: file,
    hash: createHash('sha256').update(text).digest('hex').slice(0, 12),
    labels: [...new Set(labels)].slice(0, 18)
  };
}
for (const app of catalog) {
  const reg = registry.find((a) => a.id === app.id);
  app.href = reg ? app.pages[0].path : workPaths[app.id];
  app.iconSvg = renderToStaticMarkup(
    React.createElement(reg?.icon.glyph || icons[names[app.id]], { size: 24, 'aria-hidden': true })
  );
  app.tone = reg?.icon.tone || colors[app.id];
  if (app.id === 'settings')
    app.sectionIcons = ['House', 'Palette', 'Bot', 'Link2', 'Shield', 'Info'].map((name) =>
      renderToStaticMarkup(React.createElement(icons[name], { size: 16, 'aria-hidden': true }))
    );
  if (rePages[app.id])
    app.pages = rePages[app.id].map(([label, url], i) => ({
      id: String(i),
      label,
      path: url,
      template: app.pages[Math.min(i, app.pages.length - 1)].template
    }));
  for (const [i, p] of app.pages.entries()) {
    const file =
      workSources[app.id] || (pages[app.id].length === 1 ? pages[app.id][0] : pages[app.id][i]);
    Object.assign(p, sourceInfo(file));
    p.visual = app.id === 'settings' && i < 2;
    p.reconstruction =
      ['files', 'settings'].includes(app.id) ||
      ['/tenant/endpoints', '/tenant/users', '/tenant/usage'].includes(p.path);
    p.review = p.visual
      ? '现有页面已视觉核对'
      : p.reconstruction
        ? '基于源码校准 · 待登录态视觉复核'
        : '现有组件结构索引 · 待视觉复核';
    evidence.push({
      app: app.id,
      page: p.label,
      route: p.path,
      ...sourceInfo(file),
      review: p.review,
      pending: !!p.pending
    });
  }
}
html = html.replace(
  /(<style id="source-reference-css">)[\s\S]*?(<\/style>)/,
  '$1' + fs.readFileSync(path.join(artifact, 'reference.css'), 'utf8') + '$2'
);
html = html.replace(
  /\/\/ BEGIN SOURCE REFERENCE RENDERER[\s\S]*?\/\/ END SOURCE REFERENCE RENDERER/,
  '// BEGIN SOURCE REFERENCE RENDERER\n' +
    fs.readFileSync(path.join(artifact, 'reference-renderer.js'), 'utf8') +
    '\n// END SOURCE REFERENCE RENDERER'
);
const json = JSON.stringify(catalog).replaceAll('<', '\\u003c');
html = html.replace(
  /(<script id="catalog" type="application\/json">)[\s\S]*?(<\/script>)/,
  '$1' + json + '$2'
);
const logo =
  'data:image/svg+xml;base64,' +
  fs.readFileSync(path.join(root, 'public/logo.svg')).toString('base64');
html = html.replace(/(<img id="keeco-logo"[^>]*src=")[^"]*(")/, '$1' + logo + '$2');
const actualIconCss = fs.readFileSync(
  path.join(root, 'src/client/app/workspace/ApplicationIcon.css'),
  'utf8'
);
html = html.replace(
  /\/\* BEGIN EXISTING ICON CSS \*\/[\s\S]*?\/\* END EXISTING ICON CSS \*\//,
  '/* BEGIN EXISTING ICON CSS */\n' + actualIconCss + '\n/* END EXISTING ICON CSS */'
);
fs.writeFileSync(htmlPath, html);
fs.writeFileSync(
  path.join(artifact, 'reference-manifest.json'),
  JSON.stringify(
    {
      basis:
        'Current source code; desktop and settings screenshots captured in guest session. No authenticated management screenshots.',
      evidence
    },
    null,
    2
  ) + '\n'
);
console.log(
  'Reference manifest generated for ' +
    catalog.length +
    ' applications; ' +
    evidence.length +
    ' page/section references.'
);
