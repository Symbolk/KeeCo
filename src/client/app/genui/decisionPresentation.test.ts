import { expect, it } from 'vitest';
import { decisionSummary } from './decisionPresentation';

it.each(['rule', 'llm', 'learned', 'specialized'])(
  'keeps routine %s completion quiet, while preserving interventions',
  (providerKind) => {
    const completion = {
      point: 'agent.turn.complete',
      providerKind,
      choice: 'complete',
      status: 'applied'
    };
    expect(decisionSummary(completion)).toBeNull();
    expect(decisionSummary({ ...completion, providerKind: 'human' })).toContain('人工 · 确认完成');
    expect(decisionSummary({ ...completion, choice: 'continue' })).toContain('继续检查和执行');
    expect(decisionSummary({ ...completion, choice: 'block' })).toContain('停止本任务');
    expect(decisionSummary({ ...completion, choice: null, status: 'pending' })).toContain(
      '未作出决定'
    );
    expect(decisionSummary({ ...completion, status: 'failed' })).toContain('未应用');
  }
);

it('hides only applied automatic recovery termination, preserving actual user decisions', () => {
  const termination = {
    point: 'agent.failure.recover',
    providerKind: 'rule',
    choice: 'propagate',
    status: 'applied'
  };
  expect(decisionSummary(termination)).toBeNull();
  expect(decisionSummary({ ...termination, providerKind: 'human' })).toContain(
    '人工 · 停止本次尝试'
  );
  expect(decisionSummary({ ...termination, status: 'pending' })).toContain('未应用');
  expect(decisionSummary({ ...termination, choice: 'retry' })).toContain('重试模型请求');
  expect(decisionSummary({ ...termination, choice: 'replan' })).toContain('调整方案后继续');
});
