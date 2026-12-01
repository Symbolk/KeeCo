import { desktopText, type DesktopLanguage } from './localization.js';

export const lightStartupBackground = '#f7f8fa';
export const darkStartupBackground = '#0f1115';

const startupSteps = {
  environment: '准备运行环境',
  'local-data': '初始化本地数据',
  'builtin-apps': '初始化内置应用',
  interface: '加载界面'
} as const;

export type DesktopStartupStage = keyof typeof startupSteps;

export function startupPageUrl(language: DesktopLanguage, logo: string): string {
  const text = (source: string) => escapeHtml(desktopText(source, language));
  const steps = Object.values(startupSteps).map(
    (label, index) =>
      `<li data-state="${index === 0 ? 'active' : 'pending'}"${index === 0 ? ' aria-current="step"' : ''}>${text(label)}</li>`
  );
  return staticPageUrl(
    language,
    '正在启动 KeeCo',
    `<main class="startup">
      ${logo ? `<div class="startup-logo" aria-hidden="true" style="--logo: url(data:image/svg+xml;base64,${logo})"></div>` : ''}
      <h1>${text('正在启动 KeeCo')}</h1>
      <ol id="startup-steps" aria-label="${text('启动步骤')}" data-active-step="0">${steps.join('')}</ol>
      <p id="startup-status" class="visually-hidden" role="status">${text(startupSteps.environment)}</p>
    </main>`
  );
}

export function startupStageScript(url: string, stage: DesktopStartupStage): string {
  const index = Object.keys(startupSteps).indexOf(stage);
  return `(() => {
    if (location.href !== ${JSON.stringify(url)}) return;
    const steps = document.getElementById('startup-steps');
    if (!steps || Number(steps.dataset.activeStep) >= ${index}) return;
    steps.dataset.activeStep = '${index}';
    for (let position = 0; position < steps.children.length; position++) {
      const step = steps.children[position];
      step.dataset.state = position < ${index} ? 'complete' : position === ${index} ? 'active' : 'pending';
      if (position === ${index}) step.setAttribute('aria-current', 'step');
      else step.removeAttribute('aria-current');
    }
    document.getElementById('startup-status').textContent = steps.children[${index}].textContent;
  })()`;
}

export function fatalPageUrl(code: string, message: string, language: DesktopLanguage): string {
  const text = (source: string) => escapeHtml(desktopText(source, language));
  return staticPageUrl(
    language,
    'KeeCo 启动失败',
    `<main class="failure" role="alert">
      <svg class="failure-symbol" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v6m0 3v1"/></svg>
      <h1>${text('KeeCo 本地服务未能启动')}</h1>
      <p>${escapeHtml(message)}</p>
      <p>${text('错误代码：')}<code>${escapeHtml(code)}</code></p>
      <p>${text('请退出后重试。若问题持续，请查看数据目录下的')} <code>logs/backend.log</code>.</p>
    </main>`
  );
}

function staticPageUrl(language: DesktopLanguage, title: string, content: string): string {
  const html = `<!doctype html>
<html lang="${language}">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'">
<title>${escapeHtml(desktopText(title, language))}</title>
<style>
  :root {
    color-scheme: light dark;
    --background: ${lightStartupBackground};
    --foreground: #1b2331;
    --secondary: #515d70;
    --track: #dce3ee;
    --accent: #3264d6;
    --code: #17499e;
    --error: #aa3935;
  }
  @media (prefers-color-scheme: dark) {
    :root {
      --background: ${darkStartupBackground};
      --foreground: #e6e8eb;
      --secondary: #aab1bd;
      --track: #293445;
      --accent: #90adf5;
      --code: #8ad4c8;
      --error: #f29b94;
    }
  }
  body {
    margin: 0;
    min-height: 100vh;
    display: grid;
    place-items: center;
    background: var(--background);
    color: var(--foreground);
    font: 15px/1.6 -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
  }
  main { max-width: 520px; padding: 32px; }
  h1 { font-size: 20px; font-weight: 600; margin: 0; }
  .startup { width: min(240px, 75vw); text-align: center; }
  .startup-logo {
    width: 46px;
    height: 46px;
    margin: 0 auto 14px;
    mask: var(--logo) center / 140% no-repeat;
    background: var(--foreground);
    opacity: 0.62;
  }
  #startup-steps {
    display: grid;
    gap: 8px;
    width: max-content;
    max-width: 100%;
    margin: 20px auto 0;
    padding: 0;
    list-style: none;
    text-align: start;
    color: var(--secondary);
  }
  #startup-steps li { display: flex; align-items: baseline; gap: 10px; }
  #startup-steps li::before {
    content: "";
    box-sizing: border-box;
    display: inline-block;
    flex: none;
    width: 8px;
    height: 8px;
    border: 1px solid var(--secondary);
    border-radius: 50%;
  }
  #startup-steps li[data-state="active"] { font-weight: 600; color: var(--foreground); }
  #startup-steps li[data-state="active"]::before { border-color: var(--accent); background: var(--accent); }
  #startup-steps li[data-state="complete"]::before {
    height: 5px;
    border: solid var(--accent);
    border-width: 0 0 1.5px 1.5px;
    border-radius: 0;
    transform: translateY(-2px) rotate(-45deg);
  }
  .visually-hidden {
    position: absolute;
    width: 1px;
    height: 1px;
    margin: 0;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }
  @media (prefers-reduced-motion: no-preference) {
    .startup-logo { animation: startup-logo-breathe 2.8s ease-in-out infinite; }
    @keyframes startup-logo-breathe {
      0%, 100% { opacity: 0.28; }
      50% { opacity: 0.78; }
    }
  }
  .failure-symbol { width: 40px; height: 40px; margin-bottom: 20px; color: var(--error); }
  .failure p { color: var(--secondary); }
  code { background: var(--track); padding: 2px 6px; border-radius: 4px; color: var(--code); }
</style>
</head>
<body>${content}</body></html>`;
  return `data:text/html;charset=utf-8,${encodeURIComponent(html)}`;
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}
