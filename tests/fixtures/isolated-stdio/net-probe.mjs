import { createConnection } from 'node:net';

const host = process.argv[2] ?? '127.0.0.1';
const port = Number(process.argv[3] ?? '1');
const socket = createConnection({ host, port });
socket.on('connect', () => {
  process.stdout.write('connected\n');
  socket.end();
  process.exit(0);
});
socket.on('error', (error) => {
  process.stdout.write(`denied:${error.code ?? 'error'}\n`);
  process.exit(0);
});
