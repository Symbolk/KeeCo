const { clientPluginRoots } = require('../lib/plugin-client-roots.cjs');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const postcss = require('postcss');
const selectorParser = require('postcss-selector-parser');
const controls =
  /^(CanvasSelectionTarget|KeyboardCapture|PrimaryActionButton|TimelineNavigationButton|MessageActionButton|SidebarLink|SidebarIconButton|SidebarSectionButton|SidebarItemButton|SidebarRow|Button|AnchoredPanel|ActionSurface|SplitHandle|ResizeHandle|OutlineButton|TreeRow|ChoiceCard|TextInput|MultilineInput|IconButton|CopyButton|SaveButton|ConfirmActionButton|HighImpactActionButton|Input|TextArea|Select|ChoiceInput|ColorInput|ColorSwatch|FilePicker|Radio|Checkbox|Switch|InputNumber|UnitInputNumber|UnifiedSearchInput|SearchAutocomplete|SearchInput|CatalogBrowseControls|CatalogViewControls|GlobalTagSelect|DatePicker|TimePicker|Slider|Segmented|Tree|TreeSelect|AutoComplete|Cascader|Dropdown|Menu|Pagination|Upload|ColorPicker|Rate|Transfer|Mentions|AgentInputComposer|AgentComposer|DesktopDock|ApplicationWindow|ApplicationTitlebar|WindowControls|Card|SystemCard|Table|List|Tabs|Tooltip|Popover|Alert|Badge|Steps|Collapse)$/;
const visual =
  /^(color|background.*|border.*|outline.*|box-shadow|padding.*|font.*|line-height|appearance|opacity|filter|--(?:tlaic|ant|app)-(?:color|surface|primary|border|text).*)$/;
function walk(dir) {
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));
}
/** Resolve import aliases before matching CSS, so TextButton/AntSelect cannot bypass the boundary. */
function findControlOverrides(root, { includeCatalog = true } = {}) {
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
          if (visual.test(decl.prop))
            violations.push(
              `${path.relative(root, file)}: ${rule.selector} { ${decl.prop}: ${decl.value} }`
            );
        });
    });
  }
  return violations;
}
module.exports = { findControlOverrides };
if (require.main === module) {
  const result = findControlOverrides(path.resolve('src/client'), {
    includeCatalog: true
  });
  console.log(JSON.stringify(result, null, 2));
  process.exitCode = result.length ? 1 : 0;
}
