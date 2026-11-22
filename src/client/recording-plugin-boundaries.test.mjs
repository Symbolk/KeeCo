import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import ts from 'typescript';

test('composer, session workspace and application shells contain only generic extension plumbing', async () => {
  const violations = [];
  for (const file of [
    'app/App.tsx',
    'app/desktop/DesktopHome.tsx',
    'app/session/SessionPage.tsx',
    'app/session/SessionComposerAdapter.tsx',
    'app/session/SessionComposerInput.tsx',
    'components/advanced/AgentInputComposer.tsx',
    'shared/pluginUI/sessionExtensions.tsx',
    'shared/pluginUI/index.tsx'
  ]) {
    const source = await readFile(new URL(file, import.meta.url), 'utf8');
    const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    function visit(node) {
      if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
        const specifier = node.moduleSpecifier?.text ?? '';
        if (/(?:meeting|speech|recording)/i.test(specifier))
          violations.push(`${file}: ${specifier}`);
      }
      if (
        ts.isStringLiteral(node) &&
        /^(?:recording\.|keeco\.meeting|meeting$|voice$)/.test(node.text)
      )
        violations.push(`${file}: hardcoded ${node.text}`);
      if (
        ts.isIdentifier(node) &&
        /^(?:useUnifiedMeeting|useStreamingSpeechInput|MeetingRuntimeProvider|MediaRecorder|AudioContext)$/.test(
          node.text
        )
      )
        violations.push(`${file}: ${node.text}`);
      ts.forEachChild(node, visit);
    }
    visit(tree);
  }
  assert.deepEqual(violations, []);
});
