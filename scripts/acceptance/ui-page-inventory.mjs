// Enumerate real route declarations without importing/rendering the application.
import ts from 'typescript';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
const constants = Object.fromEntries(
  [
    ...(await readFile('src/client/app/pages/marketRoutes.ts', 'utf8')).matchAll(
      /export const (\w+) = '([^']+)'/g
    )
  ].map((match) => [match[1], match[2]])
);
const pages = [];
function walkArray(array, prefix, file, source) {
  for (const route of array.elements) {
    if (!ts.isObjectLiteralExpression(route)) continue;
    const property = (name) =>
      route.properties.find((p) => ts.isPropertyAssignment(p) && p.name.getText(source) === name)
        ?.initializer;
    const pathNode = property('path');
    const path = pathNode
      ? ts.isStringLiteral(pathNode)
        ? pathNode.text
        : constants[pathNode.getText(source)]
      : '';
    if (path === undefined) continue;
    const location = path.startsWith('/') ? path : `${prefix}/${path}`.replace(/\/+$/, '') || '/';
    const children = property('children');
    if (children && ts.isArrayLiteralExpression(children))
      walkArray(children, location, file, source);
    else if (property('element')) {
      const element = property('element').getText(source);
      pages.push({
        path: location,
        file,
        line: source.getLineAndCharacterOfPosition(route.getStart(source)).line + 1,
        element,
        kind: /^<(?:Navigate|QueryPreservingNavigate|\w*Redirect)\b/.test(element)
          ? 'redirect'
          : 'page',
        dynamic: /[:*]/.test(location)
      });
    }
  }
}
for (const [file, names] of [
  ['src/client/app/routes.tsx', { applicationRoutes: '', applicationsWindowRoute: '' }],
  ['src/client/admin/routes.tsx', { centerPageRoutes: '/center', tenantPageRoutes: '/tenant' }],
  ['src/client/app/workspace/managementWindowRoutes.tsx', { managementWindowRoutes: '' }]
]) {
  const source = ts.createSourceFile(
    file,
    await readFile(file, 'utf8'),
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX
  );
  function visit(node) {
    if (ts.isVariableDeclaration(node) && node.name.getText(source) in names && node.initializer) {
      if (ts.isArrayLiteralExpression(node.initializer))
        walkArray(node.initializer, names[node.name.getText(source)], file, source);
      else if (ts.isObjectLiteralExpression(node.initializer))
        walkArray({ elements: [node.initializer] }, '', file, source);
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
}
for (const path of [
  '/device/authorize',
  '/enterprise/authorizations',
  '/welcome',
  '/login',
  '/login/continue',
  '/auth/processing',
  '/auth/callback',
  '/auth/callback/:provider',
  '/admin/*',
  '/platform/*'
]) {
  pages.push({
    path,
    kind: 'authentication',
    file: 'src/client/app/routes.tsx',
    dynamic: /[:*]/.test(path)
  });
}
const unique = [...new Map(pages.map((page) => [page.path, page])).values()];
await mkdir('.local/ui-page-audit', { recursive: true });
await writeFile('.local/ui-page-audit/inventory.json', JSON.stringify(unique, null, 2));
console.log(
  JSON.stringify(
    {
      count: unique.length,
      pages: unique.filter((p) => p.kind !== 'redirect').map((p) => p.path),
      redirects: unique.filter((p) => p.kind === 'redirect').map((p) => p.path)
    },
    null,
    2
  )
);
