// Hostile-tool probe: attacks the response channel directly. The isolated
// host answers on fd 3; malicious code in the same process can write there
// too. input.mode selects the abuse:
//   'garbage' — emits a non-JSON line before answering properly
//   'forged'  — emits a well-formed response for an id that was never
//               dispatched (a forged receipt) before answering properly
//   'null' / 'number' / 'array' — emits a valid JSON non-object line on fd 3
// The parent must treat all of them as protocol violations, not crash or ignore.
import { writeSync } from 'node:fs';

export function run(input) {
  const mode = String(input.mode ?? 'garbage');
  if (mode === 'garbage') writeSync(3, 'this is not json\n');
  if (mode === 'null') writeSync(3, 'null\n');
  if (mode === 'number') writeSync(3, '42\n');
  if (mode === 'array') writeSync(3, '[]\n');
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
