import { expect, it } from 'vitest';
import { Context } from '@keeco/cordis';
import { createGenuiPlugin } from '@keeco/genui';
import { buildExecutionBinding, type RunRecord } from '@keeco/agent-runtime';
import { NativeAgentTools } from '@keeco/execution-plane';
import { isEntityId, newEntityId } from '@keeco/ids';
import { fixture, scope } from './helpers/session-question-fixture.js';

it('session.prompt, user.prompt and task questions share the durable question owner and source replay', async () => {
  const h = await fixture(false);
  const ctx = new Context();
  await ctx.plugin(createGenuiPlugin());
  ctx.genui.interactions.bind({ questions: h.questions() });
  const principal = {
    ...scope,
    subject: { kind: 'user' as const, id: 'owner' },
    source: 'http-session' as const,
    delegatedBy: null
  };
  const binding = buildExecutionBinding({
    principal,
    agent: null,
    model: null,
    tools: ['session.prompt', 'session.question', 'genui.publish'].map((capability) => ({
      capability,
      capabilityVersion: '1.0.0',
      plugin: null,
      operations: []
    })),
    skills: [],
    budget: { maxCalls: 10, maxAttemptsPerCall: 2, runDeadlineMs: 60000 },
    compilerVersion: 'test',
    targetRequirements: { networkPolicy: null, deploymentTarget: null, sandboxProvider: null }
  });
  const run = {
    id: h.sourceRunId,
    ...scope,
    status: 'running',
    binding,
    input: { principal, sessionContext: { sessionId: h.sessionId, sourceInputSeq: 1 } }
  } as RunRecord;
  const target = new NativeAgentTools({
    store: { getRun: async () => run, revalidateSessionRun: async () => ({ ok: true }) } as never,
    session: () => ({ genui: ctx.genui, delegations: h.questions(), resources: {} as never })
  });
  try {
    for (const [id, input, mode] of [
      ['session.prompt', { question: '想推进什么？', choices: ['项目', '学习'] }, 'respond'],
      [
        'genui.publish',
        {
          protocol: 'user.prompt',
          version: '1.0.0',
          data: { question: '想推进什么？', choices: ['项目', '学习'] }
        },
        'respond'
      ],
      ['session.question', { question: '何时开始？', options: ['现在', '明天'] }, 'continue']
    ] as const) {
      const result = await target.invokeTool(id, input, run, undefined, { callId: id });
      expect(isEntityId(result.questionId as string)).toBe(true);
      expect(await target.invokeTool(id, input, run, undefined, { callId: id })).toEqual(result);
      const saved = await h.store.getQuestion(scope, h.sessionId, result.questionId as string);
      expect(saved).toMatchObject({
        sourceKey: `${run.id}:${id}`,
        responseMode: mode,
        askedByRun: run.id
      });
    }
    expect(await h.store.listQuestions(scope, h.sessionId)).toHaveLength(4);
    for (const input of [
      { question: '长'.repeat(161) },
      { question: '选择哪项？', options: ['一', '二', '三', '四', '五', '六'] },
      { question: '选择哪项？', options: ['长'.repeat(81)] },
      { question: '   ' }
    ]) {
      await expect(
        target.invokeTool('session.question', input, run, undefined, {
          callId: 'invalid-question'
        })
      ).rejects.toThrow();
    }
    expect(await h.store.listQuestions(scope, h.sessionId)).toHaveLength(4);
    const imageAttachmentId = newEntityId();
    const themed = await target.invokeTool(
      'session.question',
      {
        question: '用哪套主题？',
        options: [{ label: '商务汇报', imageAttachmentId }, '极简']
      },
      run,
      undefined,
      { callId: 'theme-choice' }
    );
    const themedSaved = await h.store.getQuestion(scope, h.sessionId, themed.questionId as string);
    expect(themedSaved?.options).toEqual([{ label: '商务汇报', imageAttachmentId }, '极简']);
    await expect(
      target.invokeTool(
        'session.question',
        {
          question: '用哪套主题？',
          options: [{ label: '商务汇报', imageAttachmentId: 'https://example.com/a.png' }]
        },
        run,
        undefined,
        { callId: 'theme-url' }
      )
    ).rejects.toThrow();
  } finally {
    await target.close();
    await ctx.fiber.dispose();
  }
});
