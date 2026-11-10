import { createHash } from 'node:crypto';
import ts from 'typescript';
import { parse, type DefaultTreeAdapterMap } from 'parse5';
import postcss from 'postcss';
import type { BusinessAnalysisView } from '@keeco/contracts';

/** Parse authorized, bounded source text. Never evaluate scripts or fetch imports/URLs. */
export function analyzeBusinessSource(
  path: string,
  content: string
): BusinessAnalysisView['sources'][number] {
  if (content.length > 256_000) throw new Error('business_source_too_large');
  const language = /\.css$/i.test(path)
    ? 'css'
    : /\.html?$/i.test(path)
      ? 'html'
      : /\.[cm]?[jt]sx?$/i.test(path)
        ? 'javascript'
        : '';
  if (!language) throw new Error('business_source_type_unsupported');
  const facts: BusinessAnalysisView['sources'][number]['facts'] = [];
  const diagnostics: string[] = [];
  const add = (kind: string, name: string, line: number) => {
    // Findings contain symbols/labels, never literal request payloads or credentials.
    if (
      facts.length < 160 &&
      name.length <= 200 &&
      !/password|secret|token|cookie|api.?key|otp/i.test(name)
    )
      facts.push({ kind, name, line });
  };
  if (language === 'html') {
    const root = parse(content, {
      sourceCodeLocationInfo: true,
      onParseError: (error) => {
        if (diagnostics.length < 10) diagnostics.push(`${error.code}:${error.startLine}`);
      }
    });
    const visit = (node: DefaultTreeAdapterMap['node']) => {
      if ('tagName' in node) {
        const attrs = Object.fromEntries(node.attrs.map((attr) => [attr.name, attr.value]));
        if (['form', 'input', 'select', 'textarea', 'button', 'a'].includes(node.tagName)) {
          const label = attrs['aria-label'] ?? attrs['name'] ?? attrs['id'] ?? node.tagName;
          add(node.tagName, label, node.sourceCodeLocation?.startLine ?? 1);
          if (attrs['required'] !== undefined)
            add('required', label, node.sourceCodeLocation?.startLine ?? 1);
        }
      }
      if ('childNodes' in node) for (const child of node.childNodes) visit(child);
    };
    visit(root);
  } else if (language === 'css') {
    try {
      const root = postcss.parse(content, { from: path });
      root.walkRules((rule) => {
        add('selector', rule.selector, rule.source?.start?.line ?? 1);
      });
      root.walkDecls((decl) => {
        if (['display', 'visibility', 'pointer-events'].includes(decl.prop))
          add('visibility-rule', `${decl.prop}: ${decl.value}`, decl.source?.start?.line ?? 1);
      });
    } catch {
      diagnostics.push('css_parse_failed');
    }
  } else {
    const source = ts.createSourceFile(
      path,
      content,
      ts.ScriptTarget.Latest,
      true,
      /x$/i.test(path) ? ts.ScriptKind.TSX : ts.ScriptKind.TS
    );
    const visit = (node: ts.Node) => {
      const line = source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
      if (ts.isFunctionDeclaration(node) && node.name) add('function', node.name.text, line);
      if (ts.isCallExpression(node)) {
        if (
          ts.isPropertyAccessExpression(node.expression) &&
          node.expression.name.text === 'addEventListener'
        ) {
          const event = node.arguments[0];
          if (event && ts.isStringLiteral(event)) add('event', event.text, line);
        }
        if (ts.isIdentifier(node.expression) && node.expression.text === 'fetch')
          add('request', 'fetch', line);
      }
      if (
        ts.isPropertyAssignment(node) &&
        ['path', 'route'].includes(node.name.getText(source).replace(/['"]/g, '')) &&
        ts.isStringLiteral(node.initializer)
      ) {
        const route = node.initializer.text;
        if (/^\/[a-zA-Z0-9/:_-]*$/.test(route)) add('route', route, line);
      }
      if (ts.isJsxAttribute(node)) add('jsx-attribute', node.name.getText(source), line);
      ts.forEachChild(node, visit);
    };
    visit(source);
    // The parser recovers syntax errors; expose them instead of claiming complete analysis.
    const parsed = source as ts.SourceFile & { parseDiagnostics?: readonly ts.Diagnostic[] };
    for (const error of (parsed.parseDiagnostics ?? []).slice(0, 10))
      diagnostics.push(`javascript_parse_error:${error.code}`);
  }
  if (facts.length === 160) diagnostics.push('findings_truncated');
  return {
    path,
    digest: createHash('sha256').update(content).digest('hex'),
    language,
    facts,
    diagnostics
  };
}
