import test from 'node:test';
import assert from 'node:assert/strict';

import { documentTypeLabel } from './knowledgePresentation.ts';

test('documentTypeLabel 忽略大小写与 MIME 参数，未知类型保留原文', () => {
  // 文档列表/分块抽屉实际拿到的带参数 MIME 必须显示为友好名称
  assert.equal(documentTypeLabel('text/markdown; charset=utf-8'), 'Markdown');

  // 大小写不敏感（类型名与参数名皆然）
  assert.equal(documentTypeLabel('TEXT/Markdown; Charset=UTF-8'), 'Markdown');
  assert.equal(documentTypeLabel('Application/PDF'), 'PDF');

  // 参数之间允许空格
  assert.equal(documentTypeLabel('application/json;  charset=utf-8'), 'JSON');

  // 无参数时行为不变
  assert.equal(documentTypeLabel('text/markdown'), 'Markdown');

  // 未知类型保留原文（原样返回，不裁剪、不改大小写）
  assert.equal(documentTypeLabel('application/x-keeco-unknown'), 'application/x-keeco-unknown');
  assert.equal(
    documentTypeLabel('Application/X-Keeco-Unknown; Charset=UTF-8'),
    'Application/X-Keeco-Unknown; Charset=UTF-8'
  );
});
