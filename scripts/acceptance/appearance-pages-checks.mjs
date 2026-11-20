import assert from 'node:assert/strict';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { newEntityId } from '@keeco/ids';

export async function auditAppearancePages({ page, choose, origin, evidence, report }) {
  report.pages = {};
  report.fixtures = [
    'agent catalog response is a temporary UI fixture; skills and plugins use the isolated local backend'
  ];
  const now = new Date().toISOString();
  const agent = {
    id: newEntityId(),
    name: '排版检查智能体',
    subtitle: '检查说明、链接和代码展示',
    description:
      '## 使用说明\n\n支持读取资料并整理结果。\n\n[查看使用帮助](https://example.com/help)\n\n```json\n{"enabled":true}\n```',
    tags: ['文字与主题'],
    listTags: ['文字与主题'],
    plugin: '',
    department: '',
    icon: 'Bot',
    accent: '#0369a1',
    rating: 0,
    usageCount: 0,
    launchRoute: '/session',
    launchQuery: {},
    status: 'enabled',
    source: 'local',
    sortOrder: 0,
    createdAt: now,
    updatedAt: now
  };
  await page.route('**/api/self/v1/agent-center/agents*', (route) =>
    route.fulfill({ json: { data: [agent] } })
  );
  const measure = async (selector) => {
    await page.locator(`:is(${selector}):visible`).first().waitFor();
    return page
      .locator(`:is(${selector}):visible`)
      .first()
      .evaluate((el) => {
        const s = globalThis.getComputedStyle(el);
        return {
          size: parseFloat(s.fontSize),
          family: s.fontFamily,
          color: s.color,
          background: s.backgroundColor
        };
      });
  };
  for (const [profile, font, size, accent] of [
    ['standard', '微软雅黑', '标准 · 14 px', '深蓝色'],
    ['large', '宋体', '超大 · 18 px', '绿色'],
    ['dark', '宋体', '超大 · 18 px', '粉色']
  ]) {
    await page.goto(origin + '/settings');
    await choose('字体', font);
    await choose('字体大小', size);
    await page
      .getByRole('button', { name: profile === 'dark' ? '暗色' : '明亮', exact: true })
      .click();
    await choose('色彩主题', accent);
    for (const kind of ['agents', 'skills', 'plugins']) {
      await page.goto(origin + '/market/' + kind);
      const title = await measure('.catalog-item__title');
      const description = await measure('.catalog-item__description');
      const icon = await measure('.catalog-item__icon');
      await page.screenshot({ path: join(evidence, `${kind}-${profile}-list.png`) });
      await page.locator('.catalog-item:visible').first().click();
      await page.waitForURL((url) => url.pathname !== '/market/' + kind);
      const heading = await measure('main h1, .market-skill-hero-title h1, .market-skill-hero h2');
      const document = await measure('.resource-document');
      report.pages[`${kind}-${profile}`] = {
        title,
        description,
        icon,
        heading,
        document,
        url: page.url()
      };
      if (profile !== 'standard') {
        for (const key of ['title', 'description', 'heading', 'document']) {
          const current = report.pages[`${kind}-${profile}`][key];
          assert.ok(
            current.family.includes('Songti'),
            `${kind} ${key}: ${JSON.stringify(current)}`
          );
          assert.ok(
            current.size > report.pages[`${kind}-standard`][key].size,
            `${kind} ${key} must scale`
          );
        }
        assert.notEqual(icon.background, report.pages[`${kind}-standard`].icon.background);
      }
      await page.screenshot({ path: join(evidence, `${kind}-${profile}-detail.png`) });
    }
    await page.goto(origin + '/');
    await page.locator('.agent-home-send').first().waitFor();
    await mountConversationSample(page);
    const sample = '#appearance-conversation-sample ';
    const transcript = {};
    for (const [name, selector] of Object.entries({
      body: '.agent-message-markdown p',
      heading: '.agent-message-markdown h2',
      list: '.agent-message-markdown li',
      table: '.agent-message-markdown td',
      code: '.agent-message-code code',
      link: '.agent-message-markdown a',
      diagram: '.agent-message-diagram .nodeLabel',
      resourceLink: '.resource-document a'
    }))
      transcript[name] = await measure(sample + selector);
    report.pages['conversation-' + profile] = transcript;
    const accentColor = await page
      .locator('.agent-home-send')
      .first()
      .evaluate((el) => globalThis.getComputedStyle(el).backgroundColor);
    assert.equal(transcript.link.color, accentColor);
    assert.equal(transcript.resourceLink.color, accentColor);
    if (profile !== 'standard') {
      for (const name of Object.keys(transcript)) {
        assert.ok(
          transcript[name].size > report.pages['conversation-standard'][name].size,
          `conversation ${name} must scale`
        );
        if (name !== 'code')
          assert.ok(
            transcript[name].family.includes('Songti'),
            `conversation ${name} font: ${transcript[name].family}`
          );
      }
    }
    await page.screenshot({ path: join(evidence, `conversation-${profile}.png`) });
    await page.evaluate(() => globalThis.__cleanupAppearanceSample());
  }
  report.checks.push(
    'production conversation renderer fixture: body, headings, lists, tables, code, links, diagram and resource documentation follow preferences'
  );
  report.checks.push(
    'agent, skill and plugin lists and real detail documents follow fonts, size and accents in light and dark modes'
  );
}

async function mountConversationSample(page) {
  // Render the production content components inside the isolated desktop's session theme.
  // No model call or persisted conversation is involved in this visual fixture.
  await page.evaluate(
    async (pluginClient) => {
      const contentSource = await (await fetch(`${pluginClient}/AgentMessageContent.tsx`)).text();
      const mainSource = await (await fetch('/app/main.tsx')).text();
      const reactPath = contentSource.match(/from "([^"\n]*\/react\.js[^"\n]*)"/)[1];
      const domPath = mainSource.match(/from "([^"\n]*\/react-dom_client\.js[^"\n]*)"/)[1];
      const [
        { default: React },
        { default: ReactDOM },
        { AgentMessageContent },
        { ResourceDocument },
        { ComponentsProvider, theme }
      ] = await Promise.all([
        import(reactPath),
        import(domPath),
        import(`${pluginClient}/AgentMessageContent.tsx`),
        import('/components/advanced/resourceDocument/ResourceDocument.tsx'),
        import('/components/basic/index.ts'),
        import(`${pluginClient}/MessageSurface.css`)
      ]);
      const host = globalThis.document.createElement('div');
      host.id = 'appearance-conversation-sample';
      host.style.cssText =
        'position:fixed;inset:20px 30px 20px 100px;z-index:1000;overflow:auto;padding:24px;background:var(--app-surface);color:var(--app-text);';
      globalThis.document.querySelector('.self-theme').append(host);
      const root = ReactDOM.createRoot(host);
      const markdown =
        '## 会话内容检查\n\n普通正文与 **重点文字** 会跟随设置。\n\n[查看详情](https://example.com/help)\n\n- 第一项\n- 第二项\n\n| 字段 | 说明 |\n|---|---|\n| 状态 | 已完成 |\n\n```json\n{"enabled": true}\n```';
      const style = globalThis.getComputedStyle(globalThis.document.documentElement);
      const token = {
        fontSize: parseFloat(style.getPropertyValue('--keeco-font-size')),
        fontFamily: style.getPropertyValue('--keeco-font-family'),
        colorPrimary: style.getPropertyValue('--keeco-color-primary')
      };
      root.render(
        React.createElement(
          ComponentsProvider,
          {
            theme: {
              token,
              algorithm: globalThis.document.documentElement.classList.contains('theme-dark')
                ? theme.darkAlgorithm
                : theme.defaultAlgorithm
            }
          },
          React.createElement(
            'div',
            { className: 'agent-chat-page' },
            React.createElement(
              'div',
              { className: 'sess-message-bubble' },
              React.createElement(AgentMessageContent, {
                content: markdown + '\n\n```mermaid\nflowchart LR\nA[整理资料] --> B[完成任务]\n```'
              })
            ),
            React.createElement(ResourceDocument, {
              markdown:
                '### 工具说明\n\n资源正文也会跟随设置。\n\n[帮助链接](https://example.com/help)'
            })
          )
        )
      );
      globalThis.__cleanupAppearanceSample = () => {
        root.unmount();
        host.remove();
      };
    },
    `/@fs/${fileURLToPath(new URL('../../packages/plugins/src/modules/sessions/client', import.meta.url))}`
  );
  await page
    .locator('#appearance-conversation-sample .agent-message-diagram-preview svg')
    .waitFor({ timeout: 30000 });
}
