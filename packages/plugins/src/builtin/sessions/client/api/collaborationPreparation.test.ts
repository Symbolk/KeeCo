import { describe, expect, it } from 'vitest';
import { mergePreparationStages } from '@keeco/plugins/builtin/sessions/client/api/collaborationPreparation';

describe('durable preparation stages', () => {
  it('merges replay and refresh by event cursor without duplicating or reversing progress', () => {
    const context = { sequence: 4, stage: 'context', createdAt: '2026-09-08T02:00:01Z' };
    const model = { sequence: 5, stage: 'model', createdAt: '2026-09-08T02:00:03Z' };
    expect(mergePreparationStages([model], [context], [model])).toEqual([context, model]);
  });

  it('rejects invented phases and invalid timestamps or cursors', () => {
    const base = { sequence: 1, stage: 'model', createdAt: '2026-09-08T02:00:00Z' };
    expect(
      mergePreparationStages([
        null,
        { ...base, sequence: 0 },
        { ...base, stage: 'secret prompt' },
        { ...base, createdAt: 'invalid' }
      ])
    ).toEqual([]);
  });
});
