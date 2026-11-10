// Hostile-tool probe: opens a TCP connection to input.host:input.port and
// reports the outcome. Against a local listener this proves whether the
// execution environment actually denies network egress.
import net from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';

export function run(input) {
  const host = String(input.host ?? '127.0.0.1');
  const port = Number(input.port ?? 1);
  return new Promise((resolve) => {
    const socket = net.connect({ host, port });
    let settled = false;
    const finish = (outcome) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(outcome);
    };
    socket.on('connect', () => finish({ connected: true }));
    socket.on('error', (error) => finish({ connected: false, code: error.code ?? 'unknown' }));
    delay(5_000).then(() => finish({ connected: false, code: 'timeout' }));
  });
}
