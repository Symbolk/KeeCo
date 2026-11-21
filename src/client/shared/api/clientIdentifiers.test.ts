import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import ts from 'typescript';
import { expect, it } from 'vitest';

const clientRoot = resolve(__dirname, '../..');

function sources(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory())
      return ['node_modules', 'dist', 'coverage', '.vite'].includes(entry.name)
        ? []
        : sources(path);
    return entry.isFile() &&
      /\.[cm]?[jt]sx?$/.test(entry.name) &&
      !/\.(test|spec)\./.test(entry.name)
      ? [path]
      : [];
  });
}

it('keeps UUID generation out of frontend source; resource IDs belong to the backend', () => {
  const violations: string[] = [];
  for (const path of sources(clientRoot)) {
    const source = ts.createSourceFile(
      path,
      readFileSync(path, 'utf8'),
      ts.ScriptTarget.Latest,
      true
    );
    const zodIdentifiers = new Set<string>();
    for (const statement of source.statements) {
      if (
        !ts.isImportDeclaration(statement) ||
        !ts.isStringLiteral(statement.moduleSpecifier) ||
        statement.moduleSpecifier.text !== 'zod' ||
        !statement.importClause
      )
        continue;
      if (statement.importClause.name) zodIdentifiers.add(statement.importClause.name.text);
      const named = statement.importClause.namedBindings;
      if (named && ts.isNamespaceImport(named)) zodIdentifiers.add(named.name.text);
      if (named && ts.isNamedImports(named)) {
        for (const element of named.elements) {
          if ((element.propertyName ?? element.name).text === 'z')
            zodIdentifiers.add(element.name.text);
        }
      }
    }
    const visit = (node: ts.Node) => {
      const isZodUuidValidator =
        ts.isIdentifier(node) &&
        ts.isPropertyAccessExpression(node.parent) &&
        node.parent.name === node &&
        ts.isIdentifier(node.parent.expression) &&
        zodIdentifiers.has(node.parent.expression.text) &&
        /^uuidv[147]$/.test(node.text);
      if (
        (ts.isImportDeclaration(node) &&
          ts.isStringLiteral(node.moduleSpecifier) &&
          /^(uuid|uuidv[147]|@tlaic\/ids)(\/|$)/.test(node.moduleSpecifier.text)) ||
        (ts.isIdentifier(node) &&
          !isZodUuidValidator &&
          /^(randomUUID|uuidv[147]|createClientRandomId|formatClientUuid)$/.test(node.text))
      ) {
        const { line } = source.getLineAndCharacterOfPosition(node.getStart(source));
        violations.push(`${relative(clientRoot, path)}:${line + 1}`);
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  expect(violations).toEqual([]);
});
