// Read the frozen client's actual parser without changing or copying its logic.
import { readFileSync } from 'node:fs';
import {
  admittedRunFromAck,
  CollaborationRuntimeChannel
} from '@keeco/plugins/builtin/sessions/client/api/collaborationRuntime';

const input = JSON.parse(readFileSync(0, 'utf8'));
const run = input.run ?? input;
const parsed = admittedRunFromAck({ run }, run.collaborationId, run.runId);
if (!parsed) throw new Error('Original client rejected the run snapshot');
const channel = new CollaborationRuntimeChannel();
channel.primeRun(parsed);
for (const event of input.events ?? []) {
  if (!channel.applyEvent(event)) throw new Error('Original client rejected the activity event');
}
process.stdout.write(JSON.stringify(channel.snapshot(run.collaborationId, run.runId)));
