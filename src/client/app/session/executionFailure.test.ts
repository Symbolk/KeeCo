import { expect, it } from 'vitest';
import { failureText, toolFailureText } from './executionFailure';
it('shows the recorded HTTP status and includes a provider code only when it was recorded', () => {
  const historical = failureText({
    failure: { code: 'bridge_settled_failed', message: 'model provider HTTP 400' }
  });
  expect(historical).toContain('HTTP 400');
  expect(historical).not.toContain('1210');
  expect(
    failureText({
      failure: { code: 'provider_http_error', message: 'model provider HTTP 400 (1210)' }
    })
  ).toContain('服务代码 1210');
});

it.each([
  ['invalid arguments: schema mismatch', '工具调用参数不符合要求'],
  ['此文档或来源文件权限已关闭。', '避免重复创建'],
  ['生成已启动（generationId=private-id，已完成 0/14 页）。', '无需重新创建文档'],
  [
    'ppt/slideLayouts/slideLayout1.xml 的占位符放不下这段内容。请改版式或拆页，不要删掉内容。',
    '调整版式或拆页'
  ],
  ['Error: Native tool owner closed', '核对本次操作的结果']
])('explains known failure %s without exposing raw diagnostics', (error, expected) => {
  expect(toolFailureText(error)).toContain(expected);
  expect(toolFailureText({ message: error })).toContain(expected);
});
it('does not expose arbitrary provider diagnostics', () => {
  expect(toolFailureText('secret-provider-value')).toBeUndefined();
  expect(toolFailureText('[unrecognized]')).toBeUndefined();
  expect(toolFailureText('[{"message":"private"}]')).toBeUndefined();
  expect(toolFailureText('[{"code":"custom","path":[],"message":"private argument"}]')).toBe(
    '工具调用参数不符合要求，未能完成此操作。'
  );
});
it('explains the historical receipt failure on an already settled continuation', () => {
  expect(
    failureText({
      failure: { code: 'bridge_settled_failed', message: 'memory_history_envelope_unsupported' }
    })
  ).toContain('读取历史工具记录时中断');
});
it('explains a historical Office input failure without presenting it as a provider failure', () => {
  expect(
    failureText({
      failure: { code: 'bridge_settled_failed', message: 'office_history_source_unavailable' }
    })
  ).toContain('历史文档操作记录未通过校验');
});

it.each(['application_dependency_declaration_required', 'application_call_declaration_required'])(
  'explains settled authorization failure %s instead of suggesting another blind retry',
  (message) => {
    expect(failureText({ failure: { code: 'bridge_settled_failed', message } })).toContain(
      '内部执行授权校验未通过'
    );
    expect(failureText({ failure: { code: message } })).toContain('复制问题信息');
  }
);
it('explains exhausted recovery without offering a blind replay', () => {
  expect(
    failureText({ failure: { message: 'decision_blocked:tool_recovery_exhausted' } })
  ).toContain('检查已保存内容后继续');
});

it('uses the typed Office receipt even if the model-facing wording changes', () => {
  expect(toolFailureText('another provider message', 'office.not_found')).toContain('未找到文档');
  expect(
    toolFailureText('another provider message', 'office.publication_review_pending')
  ).toContain('草稿已保存');
  expect(toolFailureText('office: document or proposal not found')).toContain('未找到文档');
});

it('distinguishes the recovery actions recorded for an Office export and a stale history reference', () => {
  const old =
    '内容核验暂未完成，草稿已保存。可对同一文档重试导出；不要重新创建文档。. Supply correct parameters before retrying.';
  expect(toolFailureText(old)).toContain('同一文档');
  const last = '内容核验超时，草稿已保存。已完成 73 条初核、32 条复核。继续导出将从这里接续。';
  expect(toolFailureText(last, 'office.publication_review_timeout')).toBe(last);
  expect(toolFailureText('private upstream error', 'office.publication_review_rejected')).toContain(
    '补充依据'
  );
  expect(failureText({ failure: { message: 'office_catalog_history_source_changed' } })).toContain(
    '主题或模板'
  );
});
