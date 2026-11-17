import { Client } from '@modelcontextprotocol/client';
import { InMemoryTransport, McpServer } from '@modelcontextprotocol/server';
import type { Page } from 'playwright';
import { z } from 'zod';

export const webOperations = ['web_inspect', 'web_menu', 'web_search'] as const;
const element = z.object({
  kind: z.enum(['input', 'button']),
  semantic_name: z.string().min(1).max(128),
  page_id: z.string().regex(/^[0-9a-f]{24}$/)
});
export const webPageCatalog = z.object({
  schema: z.literal('fcompiler.ui-graph/1'),
  elements: z.array(element).min(1).max(12000)
});
const short = z.string().min(1).max(128);
const searchButton = /^(搜索|查询|检索|筛选|查找|search|filter|find|apply filters)$/iu;

// This function runs in the page for both inspection and action selection.
function formControls() {
  const dom = {
    visible(el: HTMLElement) {
      return el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
    }
  };
  const fields = Array.from(document.querySelectorAll<HTMLInputElement>('form input'))
    .filter((el) => ['text', 'email', 'url', 'tel', 'search'].includes(el.type) && dom.visible(el))
    .map((el) => {
      const previous = el.previousSibling;
      const adjacent =
        previous?.nodeType === Node.TEXT_NODE
          ? previous.textContent
              ?.trim()
              .match(/^([^：:\n]{1,128})[：:]$/u)?.[1]
              ?.trim()
          : undefined;
      const name =
        el.getAttribute('aria-label')?.trim() ||
        el.title.trim() ||
        el.placeholder.trim() ||
        adjacent ||
        el.name.trim() ||
        el.id.trim();
      return { el, name };
    })
    .filter((item) => item.name);
  const buttons = Array.from(
    document.querySelectorAll<HTMLElement>(
      'form button, form [role="button"]:not(a), form a.btn[onclick]:not([href])'
    )
  )
    .filter(dom.visible)
    .map((el) => ({
      el,
      name: el.getAttribute('aria-label')?.trim() || el.title.trim() || el.innerText.trim()
    }));
  return { fields, buttons };
}

// Start observing before the click. SPA searches may schedule the first request or
// render after the page is already idle. An unchanged old table is inconclusive.
function watchTableRefresh() {
  const tables = 'table, [role="table"], [role="grid"]';
  const dataRows = 'table tbody tr, [role="rowgroup"] [role="row"]';
  const visibleRows = () =>
    Array.from(document.querySelectorAll(dataRows)).filter(
      (row) => row.getClientRects().length > 0 && getComputedStyle(row).visibility !== 'hidden'
    );
  const originalRows = visibleRows();
  let finish!: (changed: boolean) => void;
  const result = new Promise<boolean>((resolve) => {
    finish = resolve;
  });
  const observer = new MutationObserver((records) => {
    for (const record of records) {
      const target = record.target instanceof Element ? record.target : record.target.parentElement;
      if (record.type === 'attributes') {
        if (target?.closest(tables)) {
          const rows = visibleRows();
          if (rows.length !== originalRows.length || rows.some((row, i) => row !== originalRows[i]))
            finish(true);
        }
        continue;
      }
      if (
        target?.closest('tbody, [role="rowgroup"]') ||
        [...record.addedNodes, ...record.removedNodes].some(
          (node) =>
            node instanceof Element &&
            (node.matches('tbody, [role="rowgroup"]') ||
              node.matches(tables) ||
              node.querySelector(tables))
        )
      ) {
        finish(true);
        break;
      }
    }
  });
  observer.observe(document.body, {
    subtree: true,
    childList: true,
    characterData: true,
    attributes: true,
    attributeFilter: ['aria-busy', 'hidden', 'style', 'class']
  });
  const timer = setTimeout(() => finish(false), 7000);
  return {
    result,
    stop() {
      observer.disconnect();
      clearTimeout(timer);
      finish(false);
    }
  };
}

async function inspectPage(page: Page) {
  const controls = await page.evaluateHandle(formControls);
  try {
    return await page.evaluate(({ fields, buttons }) => {
      const dom = {
        visible(e: Element) {
          return e.getClientRects().length > 0 && getComputedStyle(e).visibility !== 'hidden';
        },
        text(e: Element) {
          return (e as HTMLElement).innerText?.trim().slice(0, 240) ?? '';
        },
        items(selector: string) {
          return Array.from(document.querySelectorAll(selector)).filter(dom.visible);
        }
      };
      return {
        title: document.title,
        path: location.pathname + location.hash,
        menus: [
          ...new Set(
            dom
              .items('[role="menuitem"]')
              .map((el) => {
                const trigger = el.querySelector(
                  ':scope > [aria-haspopup], :scope > .el-sub-menu__title'
                );
                return dom.text(trigger ?? el);
              })
              .filter(Boolean)
          )
        ].slice(0, 80),
        fields: fields.map(({ name }) => name).slice(0, 40),
        buttons: [...new Set(buttons.map(({ name }) => name).filter(Boolean))].slice(0, 40),
        headers: [
          ...new Set(
            dom.items('table thead th, [role="columnheader"]').map(dom.text).filter(Boolean)
          )
        ].slice(0, 40),
        rows: dom
          .items('table tbody tr, [role="rowgroup"] [role="row"]')
          .slice(0, 100)
          .map((row) =>
            Array.from(row.querySelectorAll('td, [role="cell"], [role="gridcell"]'))
              .filter(dom.visible)
              .slice(0, 35)
              .map(dom.text)
          )
          .filter((cells) => cells.some(Boolean))
      };
    }, controls);
  } finally {
    await controls.dispose();
  }
}

/** Each MCP connection belongs to one admitted operation, one owner, and one existing tab. */
export async function callWebMcp(
  page: Page,
  name: string,
  args: Record<string, unknown>,
  graph: z.infer<typeof webPageCatalog>,
  check: () => Promise<void>
) {
  if (!webOperations.some((n) => n === name)) throw Error('Unknown page operation');
  const url = new URL(page.url());
  const verify = async () => {
    await check();
    if (new URL(page.url()).origin !== url.origin) throw Error('Website origin changed');
  };
  const render = async (reason?: string) => {
    await verify();
    const state = {
      ...(await inspectPage(page)),
      ...(reason ? { status: 'needs_input', message: reason } : {}),
      // Rows on screen before an unverified query do not attest to its result.
      ...(reason && name === 'web_search' ? { rows: [] } : {})
    };
    await verify();
    return {
      content: [{ type: 'text' as const, text: JSON.stringify(state) }],
      structuredContent: state
    };
  };
  const server = new McpServer({ name: 'klein-web', version: '1.0.0' });
  server.registerTool('web_inspect', { inputSchema: z.strictObject({}) }, () => render());
  server.registerTool(
    'web_menu',
    { inputSchema: z.strictObject({ menu: short }) },
    async ({ menu }) => {
      await verify();
      const item = page
        .getByRole('menuitem', { name: menu, exact: true })
        .filter({ visible: true });
      if ((await item.count()) !== 1)
        return render('该菜单在当前页不可见或不唯一，请先查看当前页面。');
      const target = await item.evaluate((el) => ({
        expanded:
          el.getAttribute('aria-expanded') === 'true' ||
          el.querySelector(':scope > [aria-expanded]')?.getAttribute('aria-expanded') === 'true',
        link:
          el.closest('a[href]')?.getAttribute('href') ??
          el.querySelector(':scope > a[href]')?.getAttribute('href'),
        submenu:
          el.matches('[aria-haspopup="true"],[aria-haspopup="menu"],[aria-expanded]') ||
          !!el.querySelector(':scope > .el-sub-menu__title')
      }));
      if (target.link) {
        const dest = new URL(target.link, page.url());
        if (!['https:', 'http:'].includes(dest.protocol) || dest.origin !== url.origin)
          return render('外部链接不属于当前网站。');
      } else if (!target.submenu) return render('当前菜单项不是站内链接或子菜单。');
      if (target.submenu && target.expanded) return render();
      const title = item.locator(':scope > .el-sub-menu__title');
      await verify();
      await ((await title.count()) === 1 ? title : item).click({ timeout: 5000 });
      if (target.link) {
        const destination = new URL(target.link, url);
        await page.waitForURL((current) => current.href === destination.href, { timeout: 5000 });
        // Client routers may commit the URL before rendering an asynchronously loaded view.
        await page
          .locator(
            'main form:visible, main table:visible, [role="main"] form:visible, .app-main form:visible, .app-main table:visible'
          )
          .first()
          .waitFor({ state: 'visible', timeout: 2000 })
          .catch(() => {});
      }
      await page.waitForLoadState('networkidle', { timeout: 4000 }).catch(() => {});
      return render();
    }
  );
  server.registerTool(
    'web_search',
    { inputSchema: z.strictObject({ field: short, value: z.string().max(512), button: short }) },
    async ({ field, value, button }) => {
      const fields = graph.elements.filter((e) => e.kind === 'input' && e.semantic_name === field);
      if (
        !searchButton.test(button) ||
        !fields.some((f) =>
          graph.elements.some(
            (e) => e.page_id === f.page_id && e.kind === 'button' && e.semantic_name === button
          )
        )
      )
        return render('未找到已编译的查询控件。');
      await verify();
      const controls = await page.evaluateHandle(formControls);
      let refreshed;
      const initialDocument = await page.evaluate(() => performance.timeOrigin);
      try {
        const target = await controls.evaluateHandle(
          ({ fields, buttons }, names) => {
            const boxes = fields.filter((item) => item.name === names.field);
            const box = boxes.length === 1 ? boxes[0]!.el : null;
            const actions = buttons.filter(
              (item) =>
                box && item.el.closest('form') === box.closest('form') && item.name === names.button
            );
            return { box, submit: actions.length === 1 ? actions[0]!.el : null };
          },
          { field, button }
        );
        const boxHandle = await target.getProperty('box');
        const submitHandle = await target.getProperty('submit');
        try {
          const box = boxHandle.asElement();
          const submit = submitHandle.asElement();
          if (!box) return render('查询框不可见或不唯一。');
          if (!submit) return render('当前查询表单内没有唯一的搜索按钮。');
          await verify();
          await box.fill(value, { timeout: 5000 });
          await verify();
          refreshed = await page.evaluateHandle(watchTableRefresh);
          await submit.click({ timeout: 5000 });
          const changed = await refreshed
            .evaluate((watch) => watch.result)
            .catch(async (error) => {
              if ((await page.evaluate(() => performance.timeOrigin)) !== initialDocument)
                return true;
              throw error;
            });
          if (!changed) return render('已点击搜索，尚未观察到结果表刷新。请在原网页核对。');
        } finally {
          await Promise.all([target.dispose(), boxHandle.dispose(), submitHandle.dispose()]);
        }
      } finally {
        if (refreshed) {
          await refreshed.evaluate((watch) => watch.stop()).catch(() => {});
          await refreshed.dispose();
        }
        await controls.dispose();
      }
      await page.waitForLoadState('networkidle', { timeout: 5000 }).catch(() => {});
      // Bootstrap Table marks its sibling overlay open while refreshing the server-side rows.
      // An already-idle page can satisfy networkidle before that response updates the DOM.
      await page
        .locator(
          'table[aria-busy="true"]:visible, table [aria-busy="true"]:visible, .el-loading-mask:visible, .fixed-table-loading.open:visible'
        )
        .first()
        .waitFor({ state: 'hidden', timeout: 10000 });
      return render();
    }
  );
  const client = new Client({ name: 'keeco-klein', version: '1.0.0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  try {
    await server.connect(serverTransport);
    await client.connect(clientTransport);
    const list = await client.listTools();
    if (!list.tools.some((t) => t.name === name)) throw Error('MCP page operation unavailable');
    const { resourceId: _resource, ...arguments_ } = args;
    const result = await client.callTool({ name, arguments: arguments_ });
    if (result.isError || !result.structuredContent)
      throw Error(
        result.content?.find((c) => c.type === 'text')?.text ?? 'Page MCP operation failed'
      );
    return result.structuredContent;
  } finally {
    await Promise.allSettled([client.close(), server.close()]);
  }
}
