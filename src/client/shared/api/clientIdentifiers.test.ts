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
    const visit = (node: ts.Node) => {
      if (
        (ts.isImportDeclaration(node) &&
          ts.isStringLiteral(node.moduleSpecifier) &&
          /^(uuid|uuidv[147]|@tlaic\/ids)(\/|$)/.test(node.moduleSpecifier.text)) ||
        (ts.isIdentifier(node) &&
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
