import { newEntityId } from '@keeco/ids';
import { chromium } from 'playwright';
import { expect, it } from 'vitest';
import { trialPageOperation } from '../apps/api/src/klein-page-trial.js';
import { callWebMcp } from '../apps/api/src/klein-web-mcp.js';

it('uses compiled accessible names and returns rows after a delayed render on an idle page', async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.setContent(`
      <form><input aria-label="账号" placeholder="输入关键词">
      <button type="button" aria-label="查询" onclick="setTimeout(() => {
        document.querySelector('td').textContent = '已停用'
      }, 900)">Go</button></form>
      <table><tbody><tr><td>已启用</td></tr></tbody></table>`);
    await page.waitForLoadState('networkidle');
    const graph = {
      schema: 'fcompiler.ui-graph/1' as const,
      elements: [
        { kind: 'input' as const, semantic_name: '账号', page_id: '1'.repeat(24) },
        { kind: 'button' as const, semantic_name: '查询', page_id: '1'.repeat(24) }
      ]
    };
    const check = async () => {};
    expect(await callWebMcp(page, 'web_inspect', {}, graph, check)).toMatchObject({
      fields: ['账号'],
      buttons: ['查询']
    });
    expect(
      await callWebMcp(
        page,
        'web_search',
        {
          field: '账号',
          value: 'demo',
          button: '查询'
        },
        graph,
        check
      )
    ).toMatchObject({ rows: [['已停用']] });
    await page
      .locator('button')
      .evaluate((button) =>
        button.setAttribute('onclick', "document.querySelector('td').classList.toggle('selected')")
      );
    expect(
      await callWebMcp(
        page,
        'web_search',
        {
          field: '账号',
          value: 'another-account',
          button: '查询'
        },
        graph,
        check
      )
    ).toMatchObject({ status: 'needs_input', rows: [] });
  } finally {
    await browser.close();
  }
}, 20000);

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

it('checks explicit trial conditions against the returned page and keeps the candidate reference', async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.route('https://directory.test/', (route) =>
      route.fulfill({
        contentType: 'text/html',
        body: '<title>Directory</title><table><thead><tr><th>Company</th></tr></thead><tbody><tr><td>KeeCo</td></tr></tbody></table>'
      })
    );
    await page.goto('https://directory.test/');
    const base = {
      compiledPluginId: newEntityId(),
      resourceId: newEntityId(),
      action: 'web_inspect' as const,
      arguments: {}
    };
    const graph = {
      schema: 'fcompiler.ui-graph/1' as const,
      elements: [{ kind: 'input' as const, semantic_name: 'Name', page_id: '1'.repeat(24) }]
    };
    const run = (expectation?: { header?: string; rowCell?: string }) =>
      trialPageOperation(
        page,
        { ...base, ...(expectation ? { expect: expectation } : {}) },
        'sha256:fixture',
        graph,
        async () => {}
      );
    expect(await run()).toMatchObject({ status: 'observed', checks: [] });
    expect(await run({ header: 'Company', rowCell: 'KeeCo' })).toMatchObject({
      compiledPluginId: base.compiledPluginId,
      artifactDigest: 'sha256:fixture',
      origin: 'https://directory.test',
      status: 'passed',
      checks: [
        { header: 'Company', matched: true },
        { rowCell: 'KeeCo', matched: true }
      ]
    });
    expect(await run({ rowCell: 'Kee' })).toMatchObject({
      status: 'failed',
      checks: [{ rowCell: 'Kee', matched: false }]
    });
    expect(
      await trialPageOperation(
        page,
        {
          ...base,
          action: 'web_search',
          arguments: { field: 'Name', value: 'KeeCo', button: 'Search' },
          expect: { rowCell: 'KeeCo' }
        },
        'sha256:fixture',
        graph,
        async () => {}
      )
    ).toMatchObject({ status: 'needs_input' });
  } finally {
    await browser.close();
  }
});
