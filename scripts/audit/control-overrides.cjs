const { clientPluginRoots } = require('../lib/plugin-client-roots.cjs');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const postcss = require('postcss');
const selectorParser = require('postcss-selector-parser');
const controls =
  /^(CanvasSelectionTarget|KeyboardCapture|PrimaryActionButton|TimelineNavigationButton|MessageActionButton|SidebarLink|SidebarIconButton|SidebarSectionButton|SidebarRow|Button|AnchoredPanel|ActionSurface|SplitHandle|ResizeHandle|OutlineButton|TreeRow|ChoiceCard|TextInput|MultilineInput|IconButton|CopyButton|SaveButton|ConfirmActionButton|HighImpactActionButton|Input|TextArea|Select|ChoiceInput|ColorInput|ColorSwatch|FilePicker|Radio|Checkbox|Switch|InputNumber|UnitInputNumber|UnifiedSearchInput|SearchAutocomplete|SearchInput|CatalogBrowseControls|CatalogViewControls|GlobalTagSelect|DatePicker|TimePicker|Slider|Segmented|Tree|TreeSelect|AutoComplete|Cascader|Dropdown|Menu|Pagination|Upload|ColorPicker|Rate|Transfer|Mentions|AgentInputComposer|AgentComposer|DesktopDock|ApplicationWindow|ApplicationTitlebar|WindowControls|Card|SystemCard|Table|List|Tabs|Tooltip|Popover|Alert|Badge|Steps|Collapse)$/;
const visual =
  /^(color|background.*|border.*|outline.*|box-shadow|padding.*|font.*|line-height|appearance|opacity|filter|--(?:tlaic|ant|app)-(?:color|surface|primary|border|text).*)$/;
/**
 * Host overrides recorded when the audit first became reachable in CI. Each
 * entry pins one file, selector and set of declarations, so the list can only
 * shrink: fixing a stylesheet makes its entry stale and fails the audit until
 * the entry is deleted. `owner` is accountable for the migration and `reason`
 * explains why the override is still there.
 */
const KNOWN_OVERRIDES = [
  {
    file: 'app/kee/keeWorkspace.css',
    owner: 'zhpeng',
    reason: 'Kee home predates the control boundary; migrate to shared controls',
    selector: '.kee-authority-facts dt, .kee-original-proof > summary',
    properties: ['color']
  },
  {
    file: 'app/kee/keeWorkspace.css',
    owner: 'zhpeng',
    reason: 'Kee home predates the control boundary; migrate to shared controls',
    selector: '.kee-home .kee-talk',
    properties: ['color', 'background', 'border', 'padding-inline', 'border-radius']
  },
  {
    file: 'app/kee/keeWorkspace.css',
    owner: 'zhpeng',
    reason: 'Kee home predates the control boundary; migrate to shared controls',
    selector:
      '.kee-home .kee-talk:not(:disabled):hover, .kee-home .kee-talk:not(:disabled):focus-visible',
    properties: ['background', 'color']
  },
  {
    file: 'app/kee/keeWorkspace.css',
    owner: 'zhpeng',
    reason: 'Kee home predates the control boundary; migrate to shared controls',
    selector: '.kee-home .kee-record-filters button',
    properties: ['color', 'border', 'border-radius', 'background', 'box-shadow', 'padding']
  },
  {
    file: 'app/kee/keeWorkspace.css',
    owner: 'zhpeng',
    reason: 'Kee home predates the control boundary; migrate to shared controls',
    selector: ".kee-home .kee-record-filters button[aria-pressed='true']",
    properties: ['background', 'color', 'font-weight']
  },
  {
    file: 'app/kee/keeWorkspace.css',
    owner: 'zhpeng',
    reason: 'Kee home predates the control boundary; migrate to shared controls',
    selector: ".kee-home .kee-story-step[aria-expanded='true']",
    properties: ['color', 'background']
  },
  {
    file: 'app/kee/keeWorkspace.css',
    owner: 'zhpeng',
    reason: 'Kee home predates the control boundary; migrate to shared controls',
    selector: '.kee-header-actions .kee-talk',
    properties: ['padding-inline']
  },
  {
    file: 'app/workspace/FileSystemExplorer.css',
    owner: 'zhoujiping',
    reason: 'Row hover highlight paints the row button; needs a shared row control',
    selector:
      '.file-system-entries[data-layout] .file-system-entry > .file-system-entry-open:not(:disabled):is(:hover, :active)',
    properties: ['background']
  },
  {
    file: 'app/workspace/FileSystemExplorer.css',
    owner: 'zhoujiping',
    reason: 'Row hover highlight paints the row button; needs a shared row control',
    selector:
      '.file-system-entries[data-layout] .file-system-entry-menu:not(:disabled):is(:hover, :active)',
    properties: ['background']
  },
  {
    file: '../../packages/plugins/src/builtin/office/client/OfficeToolbarChrome.css',
    owner: 'zhoujiping',
    reason:
      '#91 pins the PPT menu command footprint; keep until the control exposes a compact size',
    selector:
      '.office-ppt-font-menu .keeco-button[class], .office-ppt-paragraph-menu .keeco-button[class], .office-ppt-drawing-grid .keeco-button[class]',
    properties: ['padding-inline']
  },
  {
    file: 'app/session/sessionMedia.css',
    owner: 'zhpeng',
    reason: 'Session media play button needs a shared circular media control',
    selector: '.sess-media-load .sess-media-request',
    properties: ['border-radius', 'background', 'color']
  },
  {
    file: 'app/session/sessionMedia.css',
    owner: 'zhpeng',
    reason: 'Session media play button needs a shared circular media control',
    selector: ".sess-media-load[data-kind='video'] .sess-media-request",
    properties: ['background', 'border', 'color']
  }
];
function normalizeSelector(selector) {
  return selector
    .replace(/\s+/g, ' ')
    .replace(/\(\s+/g, '(')
    .replace(/\s+\)/g, ')')
    .replace(/\s*,\s*/g, ', ')
    .trim();
}
function walk(dir) {
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));
}
/** Resolve import aliases before matching CSS, so TextButton/AntSelect cannot bypass the boundary. */
function findControlOverrides(
  root,
  { includeCatalog = true, knownOverrides = KNOWN_OVERRIDES } = {}
) {
  const files = ['app', 'admin', 'shared'].flatMap((d) => walk(path.join(root, d)));
  for (const dir of clientPluginRoots(root)) files.push(...walk(path.join(root, dir)));
  // Compatibility styles moved into the library are not allowed to override
  // the basic controls either; changing a file's owner is not a UI migration.
  for (const directory of ['presets', 'compatibility']) {
    const styles = path.join(root, 'components/advanced/styles', directory);
    if (fs.existsSync(styles)) files.push(...walk(styles));
  }
  // Public root classes support host layout only, even when supplied by the provider
  // rather than a JSX className. Appearance still belongs to the shared control.
  const classes = new Set([
    'keeco-button',
    'keeco-input',
    'keeco-input-number',
    'keeco-select',
    'keeco-tabs',
    'keeco-checkbox'
  ]);
  const violations = [];
  const declarations = [];
  for (const file of files.filter((f) => f.endsWith('.tsx') && !f.includes('.test.'))) {
    const sf = ts.createSourceFile(
      file,
      fs.readFileSync(file, 'utf8'),
      ts.ScriptTarget.Latest,
      true
    );
    const aliases = new Set();
    for (const node of sf.statements) {
      if (
        !ts.isImportDeclaration(node) ||
        !node.moduleSpecifier.text.startsWith('@keeco/components') ||
        !node.importClause?.namedBindings ||
        !ts.isNamedImports(node.importClause.namedBindings)
      )
        continue;
      for (const spec of node.importClause.namedBindings.elements) {
        if (
          controls.test(spec.propertyName?.text ?? spec.name.text) ||
          (includeCatalog &&
            /^(CatalogItem|AdminMetricCard|StatisticCard)$/.test(
              spec.propertyName?.text ?? spec.name.text
            ))
        )
          aliases.add(spec.name.text);
      }
    }
    function visit(node) {
      if (
        (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) &&
        aliases.has(node.tagName.getText(sf).split('.')[0])
      ) {
        for (const attr of node.attributes.properties) {
          if (!ts.isJsxAttribute(attr) || !['style', 'styles'].includes(attr.name.text)) continue;
          function checkStyle(child) {
            if (ts.isPropertyAssignment(child)) {
              const key = child.name.getText(sf).replace(/^['"]|['"]$/g, '');
              const css = key.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
              if (visual.test(css))
                violations.push(
                  `${path.relative(root, file)}: ${node.tagName.getText(sf)} inline ${key} overrides shared appearance`
                );
            }
            ts.forEachChild(child, checkStyle);
          }
          checkStyle(attr);
        }
        const attr = node.attributes.properties.find(
          (a) => ts.isJsxAttribute(a) && a.name.text === 'className'
        );
        if (attr)
          for (const value of attr.getText(sf).match(/[a-zA-Z_][\w-]+/g) ?? []) {
            if (value.includes('-') && !value.startsWith('is-') && !value.startsWith('--'))
              classes.add(value);
          }
      }
      ts.forEachChild(node, visit);
    }
    visit(sf);
  }
  for (const file of files.filter((f) => f.endsWith('.css'))) {
    postcss.parse(fs.readFileSync(file, 'utf8')).walkRules((rule) => {
      let target = false;
      selectorParser((root) => {
        for (const selector of root.nodes) {
          let subject = [];
          for (const node of selector.nodes)
            if (node.type === 'combinator') subject = [];
            else subject.push(node);
          function matchesControl(n) {
            return (
              (n.type === 'class' &&
                (classes.has(n.value) ||
                  (includeCatalog && /^catalog-item(?:__|$)/.test(n.value)))) ||
              (n.type === 'tag' && /^(input|button|textarea|select|summary)$/.test(n.value)) ||
              (n.type === 'attribute' &&
                n.attribute === 'role' &&
                /^(button|tab|combobox|textbox|searchbox|checkbox|radio|switch|slider|menuitem)$/.test(
                  n.value
                )) ||
              (n.type === 'pseudo' &&
                [':is', ':where'].includes(n.value) &&
                n.nodes.some((selector) => {
                  let nestedSubject = [];
                  for (const node of selector.nodes)
                    if (node.type === 'combinator') nestedSubject = [];
                    else nestedSubject.push(node);
                  return nestedSubject.some(matchesControl);
                }))
            );
          }
          if (subject.some(matchesControl)) target = true;
        }
      }).processSync(rule.selector);
      if (target)
        rule.walkDecls((decl) => {
          if (visual.test(decl.prop)) {
            const rel = path.relative(root, file).split(path.sep).join('/');
            violations.push(`${rel}: ${rule.selector} { ${decl.prop}: ${decl.value} }`);
            declarations.push({
              file: rel,
              selector: rule.selector,
              property: decl.prop,
              violation: violations.length - 1
            });
          }
        });
    });
  }
  const consumed = new Set();
  for (const entry of knownOverrides) {
    const selector = normalizeSelector(entry.selector);
    for (const property of entry.properties) {
      const position = declarations.findIndex(
        (declaration, index) =>
          !consumed.has(index) &&
          declaration.file === entry.file &&
          declaration.property === property &&
          normalizeSelector(declaration.selector) === selector
      );
      if (position === -1)
        violations.push(`stale known override: ${entry.file}: ${entry.selector} { ${property} }`);
      else consumed.add(position);
    }
  }
  const allowed = new Set(
    declarations
      .filter((_, index) => consumed.has(index))
      .map((declaration) => declaration.violation)
  );
  return violations.filter((_, index) => !allowed.has(index));
}
module.exports = { findControlOverrides };
if (require.main === module) {
  const result = findControlOverrides(path.resolve('src/client'), {
    includeCatalog: true
  });
  console.log(JSON.stringify(result, null, 2));
  process.exitCode = result.length ? 1 : 0;
}
