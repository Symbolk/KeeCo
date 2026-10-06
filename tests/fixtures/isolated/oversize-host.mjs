import { createInterface } from 'node:readline';
import { writeSync } from 'node:fs';
createInterface({ input: process.stdin }).on('line', (line) => {
  const message = JSON.parse(line);
  if (message.init) writeSync(3, JSON.stringify({ ready: true, tools: 1 }) + '\n');
  else
    writeSync(
      3,
      JSON.stringify({
        id: message.id,
        outcome: 'succeeded',
        output: { value: 'x'.repeat(message.input.bytes) }
      }) + '\n'
    );
});
