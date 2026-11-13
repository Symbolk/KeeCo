import { describe, expect, it } from 'vitest';
import type { CallCorrelationRecord } from '@keeco/harness';
import type { ReviewScope } from '@keeco/office';
import { continueOfficeEdits } from '../packages/execution-plane/src/office-edit-continuation.js';

const initial: ReviewScope = {
  documentId: 'doc',
  version: 2,
  digest: 'a'.repeat(64),
  format: 'xlsx',
  intent: 'edit'
};
function saved(base = 2, from = 'a', to = 'b'): CallCorrelationRecord {
  return {
    runId: 'run',
    callId: `write-${base}`,
    attemptId: 'attempt',
    providerOrTool: 'session.office',
    intent: {
      schemaDigest: 'schema',
      sideEffect: 'idempotent',
      arguments: {
        operation: 'transact',
        arguments: {
          documentId: 'doc',
          baseVersion: base,
          baseDigest: from.repeat(64),
          commands: []
        }
      }
    },
    receipt: {
      outcome: 'succeeded',
      result: {
        isError: false,
        content: [
          {
            type: 'text',
            text: JSON.stringify({
              documentId: 'doc',
              version: base + 1,
              digest: to.repeat(64),
              format: 'xlsx'
            })
          }
        ]
      }
    }
  } as CallCorrelationRecord;
}
describe('whole-document edit continuation', () => {
  it('reconstructs a contiguous same-Run chain from durable receipts, including after a target restart', () => {
    const calls = [saved(3, 'b', 'c'), saved()];
    const result = continueOfficeEdits([initial], 'run', calls);
    expect(result).toEqual([{ ...initial, version: 4, digest: 'c'.repeat(64) }]);
    expect(continueOfficeEdits([initial], 'run', calls)).toEqual(result);
    expect(initial.version).toBe(2);
  });
  it('follows actual native MCP envelopes without losing the same-Run edit grant', () => {
    const first = saved();
    const second = saved(3, 'b', 'c');
    const native = (call: CallCorrelationRecord) =>
      ({
        ...call,
        providerOrTool: 'office.transact',
        intent: {
          ...call.intent,
          arguments: {
            arguments: call.intent!.arguments['arguments']
          }
        }
      }) as CallCorrelationRecord;
    expect(continueOfficeEdits([initial], 'run', [native(first), native(second)])).toEqual([
      { ...initial, version: 4, digest: 'c'.repeat(64) }
    ]);
    const malformed = native(first);
    (malformed.intent as { arguments: unknown }).arguments = {
      operation: 'transact',
      arguments: { documentId: 'doc', baseVersion: 2, baseDigest: 'a'.repeat(64) }
    };
    expect(continueOfficeEdits([initial], 'run', [malformed])).toEqual([initial]);
  });
  it('never follows another Run, a gap or a changed baseline', () => {
    expect(continueOfficeEdits([initial], 'other', [saved()])).toEqual([initial]);
    expect(continueOfficeEdits([initial], 'run', [saved(3, 'b', 'c')])).toEqual([initial]);
    expect(continueOfficeEdits([initial], 'run', [saved(2, 'd', 'b')])).toEqual([initial]);
    expect(continueOfficeEdits([initial], 'run', [saved(), saved(4, 'd', 'e')])[0]?.version).toBe(
      3
    );
  });
  it('keeps partial selections, annotation references, analysis and suggestions pinned', () => {
    for (const change of [
      { sheetId: 's1' },
      { cell: 'B4' },
      { blockId: 'p1' },
      { endCharacter: 3 },
      { intent: 'analyze' },
      { intent: 'suggest' },
      { reviewAnnotations: [{ id: 'a', updatedAt: 'now' }] }
    ]) {
      const scope = { ...initial, ...change } as ReviewScope;
      expect(continueOfficeEdits([scope], 'run', [saved()])).toEqual([scope]);
    }
  });
  it('does not turn failure or a proposal into direct-edit authority', () => {
    const failure = saved();
    expect(
      continueOfficeEdits([initial], 'run', [
        {
          ...failure,
          receipt: { outcome: 'failed', result: failure.receipt?.result }
        } as CallCorrelationRecord
      ])
    ).toEqual([initial]);
    const proposed = {
      ...saved(),
      receipt: {
        outcome: 'succeeded',
        result: {
          documentId: 'doc',
          version: 3,
          digest: 'b'.repeat(64),
          format: 'xlsx',
          proposalId: 'proposal'
        }
      }
    } as CallCorrelationRecord;
    expect(continueOfficeEdits([initial], 'run', [proposed])).toEqual([initial]);
  });
});
