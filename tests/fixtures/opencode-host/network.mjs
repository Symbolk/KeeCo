import { createServer, get } from 'node:http';
import { readFileSync } from 'node:fs';
const [approved, forbiddenBind, forbiddenConnect, marker] = process.argv.slice(2);
const server = createServer((request, response) => {
  response.writeHead(request.headers.authorization === 'Basic test' ? 200 : 401);
  response.end('local-only');
});
await new Promise((resolve, reject) => {
  server.on('error', reject);
  server.listen(Number(approved), '127.0.0.1', resolve);
});
const request = (port, authorization) =>
  new Promise((resolve) => {
    const call = get(
      { hostname: '127.0.0.1', port, headers: authorization ? { authorization } : {} },
      (response) => {
        response.resume();
        resolve(response.statusCode);
      }
    );
    call.on('error', () => resolve('denied'));
    call.setTimeout(2000, () => {
      call.destroy();
      resolve('timeout');
    });
  });
const other = createServer();
const bind = await new Promise((resolve) => {
  other.on('error', () => resolve('denied'));
  other.listen(Number(forbiddenBind), '127.0.0.1', () => {
    other.close();
    resolve('allowed');
  });
});
let read = 'allowed';
try {
  readFileSync(marker);
} catch {
  read = 'denied';
}
console.log(
  JSON.stringify({
    anonymous: await request(Number(approved)),
    authenticated: await request(Number(approved), 'Basic test'),
    unrelated: await request(Number(forbiddenConnect)),
    bind,
    read,
    noProxy: process.env.NO_PROXY
  })
);
