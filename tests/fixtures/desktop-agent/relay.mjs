import { readFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { join } from 'node:path';
const endpoint = 'http://keeco-model.invalid/v1/chat/completions';
const call = async (model, tools = [{ type: 'function', function: { name: 'Read' } }]) => {
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ model, messages: [], tools })
  });
  return { status: response.status, text: await response.text() };
};
const bind = (path) =>
  new Promise((resolve) => {
    const server = createServer();
    server.once('error', () => resolve('denied'));
    server.listen(path, () => server.close(() => resolve('allowed')));
  });
const invalid = await call('unauthorized-model');
const valid = await call('allowed-model');
const invalidTools = await call('allowed-model', [
  { type: 'function', function: { name: 'Bash' } }
]);
let sibling = 'allowed';
try {
  await readFile(process.argv[2]);
} catch {
  sibling = 'denied';
}
console.log(
  JSON.stringify({
    invalid,
    valid,
    invalidTools,
    sibling,
    proxyPort: new URL(process.env.HTTP_PROXY).port,
    privateSocket: await bind(join(process.env.TMPDIR, 'private.sock')),
    workspaceSocket: await bind(join(process.cwd(), 'unapproved.sock')),
    leakedSecret: JSON.stringify(process.env).includes('upstream-key-for-test')
  })
);
setInterval(() => {}, 1000);
