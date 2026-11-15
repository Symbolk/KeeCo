import ts from 'typescript';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = dirname(fileURLToPath(import.meta.url));
const sources = JSON.parse(readFileSync(resolve(root, 'sources.json'), 'utf8'));
for (const [name, path] of Object.entries(sources)) {
  let source = readFileSync(resolve(root, 'upstream', path), 'utf8');
  if (name === 'chat-settings') {
    const ast = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true);
    source = ast.statements.filter(node => ts.isVariableStatement(node) && node.declarationList.declarations.some(d => ['DEFAULT_TRANSCRIPT_VIEW_MODE','DEFAULT_FOLDED_REPLIES','COLLAPSE_TIMINGS','FOLDED_REPLIES'].includes(d.name.getText(ast)))).map(node => node.getFullText(ast)).join('\n');
  }
  if (name === 'values') {
    const ast = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true);
    source = ast.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === 'assertNever').getFullText(ast);
  }
  let js = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2023,
    module: ts.ModuleKind.ESNext, verbatimModuleSyntax: false } }).outputText;
  js = js.replace(/\.ts(['"])/g, '.js$1')
    .replaceAll("'@deepseek-ai/dsh-client-store'", "'../store.js'")
    .replaceAll("'@deepseek-ai/dsh-util-values'", "'../values.js'")
    .replaceAll("'@deepseek-ai/dsh-brand'", "'../brand.js'")
    .replaceAll("'../chat-settings.js'", "'./chat-settings.js'");
  if (name === 'store') js = js.replaceAll('process.env.NODE_ENV', JSON.stringify('production'));
  const output = resolve(root, '../../packages/dsh-conversation-core/src', name + '.js');
  mkdirSync(dirname(output), { recursive: true });
  writeFileSync(output, '// MIT © 2026 DeepSeek. Generated from pinned upstream; see PROVENANCE.md.\n' + js);
}
