import { Linter } from 'eslint';
import { it } from 'node:test';
import assert from 'node:assert/strict';
import { structuredFeedback, contentLoading } from './feedback-lint.mjs';

const lint = (jsx) =>
  new Linter().verify(`const view = ${jsx};`, [
    {
      languageOptions: { parserOptions: { ecmaFeatures: { jsx: true } } },
      plugins: { keeco: { rules: { feedback: structuredFeedback } } },
      rules: { 'keeco/feedback': 'error' }
    }
  ]);

it('rejects a bare error even when it has a retry button', () => {
  assert.equal(lint('<p role="alert">读取失败<button>重试</button></p>').length, 1);
  assert.equal(lint('<div role={failed ? "alert" : "status"}>{message}</div>').length, 1);
});
it('accepts shared feedback and existing graphical recovery panels', () => {
  for (const jsx of [
    '<StatusNotice tone="error">读取失败</StatusNotice>',
    '<section role="alert"><CircleAlert /><h2>读取失败</h2><button>重试</button></section>',
    '<p className="sr-only" role="alert">读取失败</p>',
    '<p>用户正文</p>'
  ])
    assert.equal(lint(jsx).length, 0);
});

it('requires a content region for reads and module fallback while allowing local action feedback', () => {
  const messages = (jsx) =>
    new Linter().verify(`const view = ${jsx};`, [
      {
        languageOptions: { parserOptions: { ecmaFeatures: { jsx: true } } },
        plugins: { keeco: { rules: { loading: contentLoading } } },
        rules: { 'keeco/loading': 'error' }
      }
    ]);
  assert.equal(messages('<StatusNotice tone="loading">正在读取资料</StatusNotice>').length, 1);
  assert.equal(
    messages('<Suspense fallback={<StatusNotice tone="loading">Opening</StatusNotice>} />').length,
    1
  );
  for (const jsx of [
    '<ContentState busy title="正在读取资料" />',
    '<StatusNotice as="span" tone="loading">正在读取字段</StatusNotice>',
    '<StatusNotice placement="overlay" tone="loading">正在读取数据</StatusNotice>',
    '<StatusNotice tone="loading">正在保存修改</StatusNotice>'
  ])
    assert.equal(messages(jsx).length, 0);
});
