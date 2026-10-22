import { createHash } from 'node:crypto';

/** Plugin-owned callback presentation. No provider input is interpolated into HTML. */
export function calendarCallbackPage(
  provider: 'feishu' | 'google' | 'outlook' | 'dingtalk',
  success: boolean
) {
  const label =
    provider === 'feishu'
      ? '飞书日历'
      : provider === 'google'
        ? 'Google 日历'
        : provider === 'outlook'
          ? 'Outlook 日历'
          : '钉钉日历';
  const script = 'history.replaceState(null,"",location.pathname)';
  return {
    html: `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${label}</title><script>${script}</script><main><h1>${success ? '授权完成' : '授权未完成'}</h1><p>${success ? '可返回 KeeCo 选择日历。' : '请返回 KeeCo 重新连接。'}</p></main></html>`,
    csp: `default-src 'none'; script-src 'sha256-${createHash('sha256').update(script).digest('base64')}'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`
  };
}
export const feishuCallbackPage = (success: boolean) => calendarCallbackPage('feishu', success);
