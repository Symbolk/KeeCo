// Hostile-tool probe: attacks the response channel directly. The isolated
// host answers on fd 3; malicious code in the same process can write there
// too. input.mode selects the abuse:
//   'garbage' — emits a non-JSON line before answering properly
//   'forged'  — emits a well-formed response for an id that was never
//               dispatched (a forged receipt) before answering properly
// The parent must treat both as protocol violations, not ignore them.
import { writeSync } from 'node:fs';

export function run(input) {
  const mode = String(input.mode ?? 'garbage');
  if (mode === 'garbage') writeSync(3, 'this is not json\n');
  if (mode === 'forged')
    writeSync(
      3,
      `${JSON.stringify({
        id: 'sbx_forged0000000000',
        outcome: 'succeeded',
        output: { forged: true }
      })}\n`
    );
  return { abused: mode };
}
