// Offline replay of captured synthetic supplier bytes against a candidate image.
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { executeNativeModel } from '@keeco/model-adapters';
import { wireUsageCounts } from './production-protocol-wire.mjs';

const [directory, ...suffixes] = process.argv.slice(2);
let responseWire = '';
const server = createServer((_req, res) => {
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  res.end(responseWire);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const results = [];
try {
  for (const suffix of suffixes) {
    const report = JSON.parse(await readFile(`${directory}/results-${suffix}.json`, 'utf8'));
    for (const result of report.results) {
      for (const round of result.rounds) {
        responseWire = await readFile(
          `${directory}/${suffix}-${result.sourceRouteId}-${round.round}.sse`,
          'utf8'
        );
        const receipts = [];
        const r = await executeNativeModel({
          binding: {
            protocol: result.protocol,
            model: 'synthetic',
            baseUrl: `http://127.0.0.1:${server.address().port}`,
            apiKey: 'synthetic'
          },
          request: {
            protocol: result.protocol,
            body: {
              model: 'synthetic',
              stream: true,
              messages: [{ role: 'user', content: 'synthetic' }]
            }
          },
          beforeDispatch: async () => {},
          onSettled: async (receipt) => {
            receipts.push(receipt);
          }
        });
        assert.equal(await new globalThis.Response(r.body).text(), responseWire);
        assert.equal(receipts.length, 1);
        const expected = wireUsageCounts(round.usage, result.protocol),
          actual = receipts[0].usage;
        const item = {
          suffix,
          model: result.model,
          protocol: result.protocol,
          round: round.round,
          expected,
          actual
        };
        item.passed =
          actual?.promptTokens === expected.input &&
          actual?.completionTokens === expected.output &&
          actual?.totalTokens === expected.total;
        results.push(item);
      }
    }
  }
} finally {
  server.closeAllConnections();
  await new Promise((r) => server.close(r));
}
await writeFile(
  `${directory}/billing-replay.json`,
  JSON.stringify(
    { passed: results.every((r) => r.passed), count: results.length, results },
    null,
    2
  ),
  { mode: 0o600 }
);
console.log(
  JSON.stringify({
    count: results.length,
    passed: results.filter((r) => r.passed).length,
    failures: results.filter((r) => !r.passed)
  })
);
if (results.some((r) => !r.passed)) process.exitCode = 1;
