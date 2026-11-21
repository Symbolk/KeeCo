// Deterministic stand-in for one AppWeave engine service. The supervisor under
// test must treat it exactly like a real engine: a loopback HTTP listener whose
// health body carries the ownership marker.
// argv: <port> <healthPath> <markerJson> [readyDelayMs] [--plain]
// --plain serves a body WITHOUT the marker (a foreign listener for ownership tests).
import { createServer } from 'node:http';

const [portArg, healthPath, markerJson, readyDelayArg, plainFlag] = process.argv.slice(2);
const port = Number(portArg);
const readyDelayMs = Number(readyDelayArg ?? '0');
if (!Number.isInteger(port) || port <= 0 || !healthPath || !markerJson) {
  process.stderr.write(
    'usage: service.mjs <port> <healthPath> <markerJson> [readyDelayMs] [--plain]\n'
  );
  process.exit(2);
}
if (readyDelayMs > 0) await new Promise((resolve) => setTimeout(resolve, readyDelayMs));
const server = createServer((request, response) => {
  if (request.url === healthPath) {
    response.writeHead(200, { 'content-type': 'application/json' });
    // markerJson arrives as a raw JSON fragment (including its quotes) and is
    // spliced in verbatim so the health body literally contains the marker.
    response.end(plainFlag === '--plain' ? '{"payload":"unrelated"}' : `{"payload":${markerJson}}`);
    return;
  }
  response.writeHead(404);
  response.end();
});
server.listen(port, '127.0.0.1', () => {
  process.stdout.write(`ready ${port}\n`);
});
const shutdown = () => server.close(() => process.exit(0));
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
