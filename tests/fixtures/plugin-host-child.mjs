import { createServer } from 'node:http';
const server = createServer((req, res) => {
  if (req.url === '/block') {
    for (;;) {
      /* intentional child-only CPU stall */
    }
  }
  res.setHeader('content-type', 'application/json');
  res.end(JSON.stringify({ pid: process.pid, peer: req.socket.remoteAddress }));
});
setInterval(() => process.send?.({ kind: 'heartbeat' }), 100).unref();
process.on('message', (message, socket) => {
  if (message.kind !== 'connection') return;
  socket.once('close', () => process.send?.({ kind: 'connection-closed' }));
  server.emit('connection', socket);
  socket.resume();
});
process.on('disconnect', () => process.exit(process.argv.includes('--fail-shutdown') ? 7 : 0));
process.on('SIGTERM', () => process.exit(0));
process.send({ kind: 'ready' });
