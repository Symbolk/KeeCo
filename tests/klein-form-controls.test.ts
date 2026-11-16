import { chromium } from 'playwright';
import { expect, it } from 'vitest';
import { callWebMcp } from '../apps/api/src/klein-web-mcp.js';

it('requires a unique compiled field and search action in the same visible form', async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.setContent(`
      <form><div>登录名称：<input name="loginName"></div>
        <input type="password" placeholder="密码">
        <a class="btn" onclick="const overlay=document.querySelector('aside'); overlay.classList.add('open'); setTimeout(() => { document.querySelector('td').textContent=this.closest('form').loginName.value; overlay.classList.remove('open'); }, 250)"><i></i>&nbsp;搜索</a>
        <a href="/navigate" class="btn" onclick="throw Error()">搜索</a>
      </form>
      <form><button type="button">搜索</button></form><aside class="fixed-table-loading">载入中</aside><table><tbody><tr><td>初始值</td></tr></tbody></table>`);
    await page.waitForLoadState('networkidle');
    const graph = {
      schema: 'fcompiler.ui-graph/1' as const,
      elements: [
        { kind: 'input' as const, semantic_name: '登录名称', page_id: '1'.repeat(24) },
        { kind: 'button' as const, semantic_name: '搜索', page_id: '1'.repeat(24) }
      ]
    };
    const call = (name: string, args = {}) => callWebMcp(page, name, args, graph, async () => {});
    expect(await call('web_inspect')).toMatchObject({ fields: ['登录名称'], buttons: ['搜索'] });
    const search = { field: '登录名称', value: 'test-user', button: '搜索' };
    expect(await call('web_search', search)).toMatchObject({ rows: [['test-user']] });
    await page
      .locator('form')
      .first()
      .evaluate((form) => form.append(form.querySelector('div')!.cloneNode(true)));
    expect(await call('web_search', search)).toMatchObject({ status: 'needs_input' });
  } finally {
    await browser.close();
  }
});
