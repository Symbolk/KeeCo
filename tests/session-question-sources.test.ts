import { describe, expect, it } from 'vitest';
import { existsSync } from 'node:fs';
import { isEntityId } from '@keeco/ids';
import { fixture, scope, owner } from './helpers/session-question-fixture.js';

for (const pg of [false, true])
  describe.skipIf(pg && !existsSync('.local/test-database.yaml'))(
    `question source owner (${pg ? 'PG' : 'memory'})`,
    () => {
      it('allocates UUID v7 once under concurrent source replay and rejects changed meaning', async () => {
        const h = await fixture(pg);
        const input = {
          sourceKey: `${h.sourceRunId}:prompt-call`,
          question: '想推进什么？',
          options: ['创作', '学习'],
          askedByRun: h.sourceRunId,
          responseMode: 'respond' as const
        };
        const rows = await Promise.all(
          [1, 2, 3].map(() => h.questions().ask(scope, owner, h.sessionId, input))
        );
        expect(new Set(rows.map((r) => r.question.questionId)).size).toBe(1);
        expect(isEntityId(rows[0]!.question.questionId)).toBe(true);
        expect(rows[0]!.question).toMatchObject({
          sourceKey: input.sourceKey,
          responseMode: 'respond',
          blocking: 'none'
        });
        await expect(
          h.questions().ask(scope, owner, h.sessionId, { ...input, question: '另一个问题' })
        ).rejects.toMatchObject({ code: 'question_identity_conflict' });
        await h.setStatus(h.sourceRunId, 'succeeded');
        expect(
          (await h.questions().ask(scope, owner, h.sessionId, input)).question.questionId
        ).toBe(rows[0]!.question.questionId);
        await h
          .questions()
          .answer(scope, owner, h.sessionId, 'q', { answer: '包含', followUp: false });
        const answer = await h
          .questions()
          .answer(scope, owner, h.sessionId, rows[0]!.question.questionId, { answer: '学习' });
        expect(answer.outcome).toBe('answered');
        expect(h.submitted[0]?.actor.authorityCeiling).toMatchObject({
          questionResponseMode: 'respond',
          continuationRunId: h.sourceRunId
        });
      });
      it('keeps source run validation and refuses mixing response and task continuation groups', async () => {
        const h = await fixture(pg);
        await expect(
          h.questions().ask(scope, owner, h.sessionId, {
            sourceKey: 'forged',
            question: 'hi',
            askedByRun: 'not-owned'
          })
        ).rejects.toMatchObject({ code: 'question_authorization_required' });
        const q = await h.questions().ask(scope, owner, h.sessionId, {
          sourceKey: 'prompt',
          question: 'hi',
          askedByRun: h.sourceRunId,
          responseMode: 'respond'
        });
        expect(
          await h.questions().answerBatch(scope, owner, h.sessionId, [
            { questionId: 'q', answer: '包含' },
            { questionId: q.question.questionId, answer: 'hello' }
          ])
        ).toMatchObject({ outcome: 'invalid_answer' });
      });
    }
  );
