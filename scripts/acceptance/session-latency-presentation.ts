// Replay the actual isolated HTTP receipts through the shipped presentation reducer.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { initialSessionViewState } from '../../src/client/app/session/sessionReducer.js';
import { presentationEntries } from '../../src/client/app/session/timelinePresentation.js';
import type { SessionInputView, SessionItemView } from '../../src/client/app/session/types.js';
const file = process.argv[2];
assert.ok(file, 'Pass a real-model profiling report');
const report = JSON.parse(readFileSync(file, 'utf8'));
assert.equal(report.realProvider, true);
assert.equal(report.passed, true);
const round = report.rounds.findLast((entry: { name: string }) => entry.name === 'answer');
assert.ok(round?.timeline, 'Actual Session inputs and items are required');
const items = round.timeline.items as SessionItemView[];
const state = {
  ...initialSessionViewState,
  items: Object.fromEntries(items.map((item) => [item.itemId, item])),
  itemOrder: items.map((item) => item.itemId),
  inputs: round.timeline.inputs as SessionInputView[]
};
const turns = presentationEntries(state).filter((entry) => entry.kind === 'turn');
assert.equal(turns.length, 1);
assert.ok(turns[0]?.runIds);
assert.equal(turns[0].runIds.length, 2);
assert.equal(turns[0]!.running, false);
const result = {
  realProvider: true,
  sessionId: round.sessionId,
  inputs: state.inputs.length,
  runs: turns[0]!.runIds,
  replyBlocks: turns.length,
  completed: true
};
writeFileSync(
  file.replace(/\.json$/, '-presentation.json'),
  JSON.stringify(result, null, 2) + '\n'
);
console.log(JSON.stringify(result));
