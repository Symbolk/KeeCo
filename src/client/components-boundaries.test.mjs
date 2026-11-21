import pluginClientPaths from '../../scripts/lib/plugin-client-roots.cjs';
import controlAudit from '../../scripts/audit/control-overrides.cjs';
import assert from 'node:assert/strict';
import { readFile, readdir, mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import postcss from 'postcss';

const root = path.dirname(fileURLToPath(import.meta.url));
async function walk(dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  return (
    await Promise.all(
      entries.map((e) =>
        e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]
      )
    )
  ).flat();
}

// Native controls and inline editors that predate the shared-control boundary
// and still need an owner-led migration. Entries match file + rule with a
// count: more matches stay unexpected, fewer matches fail as stale.
const NATIVE_CONTROL_RULES = {
  button: 'native button bypasses shared controls',
  input: 'native input bypasses shared controls',
  textarea: 'native textarea bypasses shared controls',
  select: 'native select bypasses shared controls',
  details: 'native details bypasses shared controls',
  summary: 'native summary bypasses shared controls'
};

const KNOWN_NATIVE_CONTROLS = [
  {
    file: 'app/kee/KeeActivity.tsx',
    owner: 'zhpeng',
    reason: 'Activity disclosures and pickers still use native controls',
    rules: { details: 3, summary: 3, select: 3 }
  },
  {
    file: 'app/kee/KeeActivityRecords.tsx',
    owner: 'zhpeng',
    reason: 'Activity record disclosures still use native details elements',
    rules: { details: 5, summary: 5 }
  },
  {
    file: 'app/kee/KeeSharedGuidance.tsx',
    owner: 'zhpeng',
    reason: 'Shared guidance disclosures and attention controls still use native controls',
    rules: { details: 2, summary: 2, textarea: 2, select: 2 }
  },
  {
    file: 'app/kee/KeeSharedMemory.tsx',
    owner: 'zhpeng',
    reason: 'Shared memory picker and disclosures still use native controls',
    rules: { select: 1, details: 2, summary: 2 }
  },
  {
    file: 'app/kee/KeeSyncSettings.tsx',
    owner: 'zhpeng',
    reason: 'Sync settings picker and disclosure still use native controls',
    rules: { select: 1, details: 1, summary: 1 }
  },
  {
    file: 'app/pages/DeviceSessionGrants.tsx',
    owner: 'zhpeng',
    reason: 'Device grant invitation form still uses native controls',
    rules: { input: 1, details: 1, summary: 1, select: 1 }
  },
  {
    file: 'app/genui/SessionVersionCompare.tsx',
    owner: 'zhpeng',
    reason: 'Version compare disclosure still uses a native details element',
    rules: { details: 1, summary: 1 }
  },
  {
    file: 'app/session/SessionMessageText.tsx',
    owner: 'zhpeng',
    reason: 'Inline citation trigger must keep the text flow; a shared button cannot stay inline',
    rules: { button: 1 }
  },
  {
    file: 'app/session/TaskDependencyGraph.tsx',
    owner: 'zhpeng',
    reason: 'Dependency graph node paints its own layout; needs a shared graph control',
    rules: { button: 1 }
  },
  {
    file: '../../packages/plugins/src/builtin/office/client/OfficePptTextEditor.tsx',
    owner: 'zhoujiping',
    reason:
      'Transparent text overlay for PPT slide editing; a shared editor cannot keep the SVG-aligned overlay',
    rules: {
      'interactive DOM role belongs in a shared control': 1,
      'editable DOM belongs in a shared editor': 1
    }
  }
];

function consumeKnownViolations(violations, known) {
  const remaining = [...violations];
  const stale = [];
  for (const entry of known) {
    for (const [rule, count] of Object.entries(entry.rules)) {
      const message = `${entry.file}: ${NATIVE_CONTROL_RULES[rule] ?? rule}`;
      let matched = 0;
      for (let index = remaining.length - 1; index >= 0 && matched < count; index -= 1) {
        if (remaining[index] === message) {
          remaining.splice(index, 1);
          matched += 1;
        }
      }
      if (matched !== count) {
        stale.push(`${message} (expected ${count}, found ${matched}; owner ${entry.owner})`);
      }
    }
  }
  return { remaining, stale };
}

test('KeeCo component entry points own UI dependencies and styling', async () => {
  const violations = [];
  const composerClasses = new Set(
    [
      ...(
        await readFile(path.join(root, 'components/advanced/AgentInputComposer.css'), 'utf8')
      ).matchAll(/\.(agent-home-[\w-]+)/g)
    ].map((match) => match[1])
  );
  for (const tree of [
    'app',
    'admin',
    'shared',
    'components',
    ...pluginClientPaths.clientPluginRoots(root)
  ])
    for (const file of await walk(path.join(root, tree))) {
      if (!/\.(tsx?|css)$/.test(file) || file.includes('.test.')) continue;
      const source = await readFile(file, 'utf8'),
        rel = path.relative(root, file);
      if (tree !== 'components' && /window\.(confirm|alert|prompt)\s*\(/.test(source))
        violations.push(`${rel}: native browser dialog bypasses shared overlays`);
      if (tree !== 'components' && /navigator\.clipboard|document\.execCommand\s*\(/.test(source))
        violations.push(`${rel}: clipboard interactions must use the shared copy control/helper`);
      if (source.includes('@tlaic/shared')) violations.push(`${rel}: legacy shared alias`);
      if (file.endsWith('.css')) {
        if (tree === 'components') continue;
        postcss.parse(source).walkRules((rule) => {
          if (
            /\.ant-|\.semi-|\.cm-|\.gedit-m-prompt-editor|\.agent-(?:composer|input-composer)|\.tm-search-input|\.system-window-controls|\.desktop-(?:application-(?:dock|window)|window-)/.test(
              rule.selector
            ) ||
            [...rule.selector.matchAll(/\.(agent-home-[\w-]+)/g)].some((match) =>
              composerClasses.has(match[1])
            )
          )
            violations.push(`${rel}: component selector ${rule.selector}`);
        });
        continue;
      }
      const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
      function check(n) {
        if (ts.isJsxAttribute(n) && n.name.getText(sf) === 'onConfirm') {
          function inspectConfirmation(child) {
            if (ts.isVoidExpression(child))
              violations.push(`${rel}: confirmation must return or await asynchronous work`);
            ts.forEachChild(child, inspectConfirmation);
          }
          inspectConfirmation(n);
        }
        const spec =
          ts.isImportDeclaration(n) || ts.isExportDeclaration(n)
            ? n.moduleSpecifier?.text
            : undefined;
        if (spec) {
          if (
            tree !== 'components' &&
            (spec === 'antd' ||
              spec.startsWith('antd/') ||
              spec === '@ant-design/pro-components' ||
              spec.startsWith('@a2ui/lit') ||
              spec.startsWith('echarts/') ||
              spec.startsWith('@monaco-editor/react') ||
              spec.startsWith('@douyinfe/semi-ui'))
          )
            violations.push(`${rel}: import shared basic/advanced instead of ${spec}`);
          if (
            tree !== 'components' &&
            spec === '@flowgram.ai/form-materials' &&
            ts.isImportDeclaration(n)
          ) {
            const bindings = n.importClause?.namedBindings;
            if (bindings && ts.isNamedImports(bindings))
              for (const item of bindings.elements)
                if (
                  ['VariableSelector', 'PromptEditor', 'JsonCodeEditor'].includes(
                    (item.propertyName ?? item.name).text
                  )
                )
                  violations.push(`${rel}: use shared WorkflowFields for ${item.name.text}`);
          }
          if (tree === 'components' && spec.startsWith('.')) {
            const target = path.relative(root, path.resolve(path.dirname(file), spec));
            if (/^(app|admin)\//.test(target))
              violations.push(`${rel}: reverse dependency ${spec}`);
            if (rel.startsWith('components/basic/') && target.startsWith('components/advanced/'))
              violations.push(`${rel}: basic depends on advanced`);
          }
          if (rel.startsWith('components/basic/') && spec.startsWith('@keeco/components/advanced'))
            violations.push(`${rel}: basic depends on advanced`);
        }
        if (tree !== 'components' && (ts.isJsxOpeningElement(n) || ts.isJsxSelfClosingElement(n))) {
          const tag = n.tagName.getText(sf);
          if (
            tag === 'ConfigProvider' &&
            n.attributes.properties.some(
              (a) => ts.isJsxAttribute(a) && a.name.getText(sf) === 'button'
            )
          )
            violations.push(`${rel}: button appearance defaults belong in ComponentsProvider`);
          if (
            /^[a-z]/.test(tag) &&
            n.attributes.properties.some(
              (a) =>
                ts.isJsxAttribute(a) &&
                a.name.getText(sf) === 'role' &&
                a.initializer &&
                ts.isStringLiteral(a.initializer) &&
                ([
                  'button',
                  'slider',
                  'switch',
                  'checkbox',
                  'radio',
                  'tab',
                  'combobox',
                  'textbox',
                  'searchbox',
                  'menuitem',
                  'dialog'
                ].includes(a.initializer.text) ||
                  (a.initializer.text === 'separator' &&
                    n.attributes.properties.some(
                      (attribute) =>
                        ts.isJsxAttribute(attribute) && attribute.name.getText(sf) === 'tabIndex'
                    )))
            )
          )
            violations.push(`${rel}: interactive DOM role belongs in a shared control`);
          if (['button', 'input', 'textarea', 'select', 'details', 'summary'].includes(tag))
            violations.push(`${rel}: native ${tag} bypasses shared controls`);
          if (
            n.attributes.properties.some(
              (attribute) =>
                ts.isJsxAttribute(attribute) &&
                attribute.name.getText(sf) === 'role' &&
                attribute.initializer &&
                ts.isStringLiteral(attribute.initializer) &&
                attribute.initializer.text === 'radio'
            )
          )
            violations.push(`${rel}: use Radio/ChoiceCard instead of a button with role=radio`);
          if (
            tag === 'a' &&
            !n.attributes.properties.some(
              (a) => ts.isJsxAttribute(a) && a.name.getText(sf) === 'href'
            )
          )
            violations.push(`${rel}: action without href must use a shared Button`);
          if (
            tag === 'Input' &&
            n.attributes.properties.some(
              (a) =>
                ts.isJsxAttribute(a) &&
                a.name.getText(sf) === 'placeholder' &&
                /搜索|筛选/.test(a.getText(sf))
            )
          )
            violations.push(`${rel}: use UnifiedSearchInput for standalone search fields`);
          if (
            n.attributes.properties.some(
              (a) => ts.isJsxAttribute(a) && a.name.getText(sf) === 'contentEditable'
            )
          )
            violations.push(`${rel}: editable DOM belongs in a shared editor`);
          if (tag === 'SaveButton') {
            // `variant` is the library's supported action hierarchy contract:
            // form submission may be solid; callers still cannot style the control.
            for (const attr of n.attributes.properties) {
              if (
                ts.isJsxAttribute(attr) &&
                ['type', 'color', 'style', 'styles', 'className'].includes(attr.name.getText(sf))
              )
                violations.push(`${rel}: SaveButton appearance override ${attr.name.getText(sf)}`);
            }
          }
        }
        ts.forEachChild(n, check);
      }
      check(sf);
    }
  const { remaining, stale } = consumeKnownViolations(violations, KNOWN_NATIVE_CONTROLS);
  assert.deepEqual(stale, [], 'stale shared-control baseline entries must be removed');
  assert.deepEqual(remaining, [], 'new shared-control violations must use shared controls');
});

test('host control appearance cannot bypass the component library through aliases', () => {
  assert.deepEqual(controlAudit.findControlOverrides(root), []);
});

test('appearance audit follows nested positive selectors without treating exclusions as controls', async () => {
  const fixture = await mkdtemp(path.join(tmpdir(), 'keeco-control-selectors-'));
  try {
    await Promise.all(
      ['app', 'admin', 'features', 'shared'].map((dir) => mkdir(path.join(fixture, dir)))
    );
    await writeFile(
      path.join(fixture, 'app', 'Example.tsx'),
      `
      import { Button as Action, Card } from '@keeco/components/basic';
      import { CatalogItem as Entry } from '@keeco/components/advanced';
      export const Example = () => <><Action className="example-save" /><Card className="example-card" /><Entry className="example-entry" /></>;
    `
    );
    await writeFile(
      path.join(fixture, 'app', 'Example.css'),
      `
      .page :is(.example-save, .content):hover { background: purple; }
      .page :where(:is(.example-save), .other) { color: white; }
      .example-card { border: 0; }
      .page [role='tab'] { padding: 6px; }
      .content:not(.example-save) { background: white; }
      .example-save span { font-weight: 600; }
      .example-entry { background: purple; }
      .page .catalog-item__icon { border-radius: 0; }
      .page .keeco-input { background: orange; }
      .page .keeco-select { width: 100%; }
    `
    );
    // The fixture exercises the detector itself, not the host allowlist.
    const violations = controlAudit.findControlOverrides(fixture, { knownOverrides: [] });
    assert.equal(violations.length, 7);
    assert.ok(violations.some((message) => message.includes('.keeco-input')));
    assert.ok(violations.some((message) => message.includes('background: purple')));
    assert.ok(violations.some((message) => message.includes(':where(:is(')));
    assert.ok(violations.some((message) => message.includes('.example-card')));
    assert.ok(violations.some((message) => message.includes("[role='tab']")));
  } finally {
    await rm(fixture, { recursive: true, force: true });
  }
});
