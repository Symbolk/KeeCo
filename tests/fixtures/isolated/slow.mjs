// Untrusted tool fixture: sleeps past any reasonable timeout, exercising the
// kill-and-respawn path on the parent side.
import { setTimeout as sleep } from 'node:timers/promises';

export async function run() {
  await sleep(60_000);
  return { value: 'slept' };
}
