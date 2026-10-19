// First-party egress probe. Runs inside the Seatbelt profile and reports, as
// one JSON line, what the OS and the host-owned proxy actually allowed.
// argv[2]: JSON { firstPartyPort, approvedHttpPort, tunnelPort }
// Node runtime globals (timers included) are declared for this directory by
// eslint.config.js; an in-file /* global */ here would redeclare them.
import { request } from 'node:http';
import { connect } from 'node:net';

const config = JSON.parse(process.argv[2] ?? '{}');
const proxyUrl = process.env.HTTPS_PROXY ?? process.env.HTTP_PROXY ?? null;
const proxy = proxyUrl ? new URL(proxyUrl) : null;

function direct(port) {
  return new Promise((resolve) => {
    const socket = connect({ host: '127.0.0.1', port });
    const timer = setTimeout(() => {
      socket.destroy();
      resolve('timeout');
    }, 3000);
    socket.on('connect', () => {
      clearTimeout(timer);
      socket.destroy();
      resolve('connected');
    });
    socket.on('error', (error) => {
      clearTimeout(timer);
      resolve(`denied:${error.code ?? 'error'}`);
    });
  });
}

function viaProxy(target, headers = {}) {
  return new Promise((resolve) => {
    if (!proxy) {
      resolve({ status: 0, body: 'no-proxy-env' });
      return;
    }
    const req = request(
      {
        host: proxy.hostname,
        port: Number(proxy.port),
        method: 'GET',
        path: target,
        headers: { host: new URL(target).host, ...headers }
      },
      (res) => {
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => {
          body += chunk;
        });
        res.on('end', () =>
          resolve({ status: res.statusCode ?? 0, body, location: res.headers.location ?? null })
        );
      }
    );
    req.setTimeout(5000, () => {
      req.destroy();
      resolve({ status: 0, body: 'timeout' });
    });
    req.on('error', (error) => resolve({ status: 0, body: `error:${error.code ?? 'error'}` }));
    req.end();
  });
}

function tunnel(port, payload) {
  return new Promise((resolve) => {
    if (!proxy) {
      resolve({ status: 0, reply: 'no-proxy-env' });
      return;
    }
    const req = request({
      host: proxy.hostname,
      port: Number(proxy.port),
      method: 'CONNECT',
      path: `127.0.0.1:${port}`
    });
    req.setTimeout(5000, () => {
      req.destroy();
      resolve({ status: 0, reply: 'timeout' });
    });
    req.on('connect', (res, socket) => {
      if (res.statusCode !== 200) {
        socket.destroy();
        resolve({ status: res.statusCode ?? 0, reply: null });
        return;
      }
      let reply = '';
      socket.setEncoding('utf8');
      socket.on('data', (chunk) => {
        reply += chunk;
      });
      socket.on('end', () => resolve({ status: 200, reply }));
      socket.on('close', () => resolve({ status: 200, reply }));
      socket.on('error', () => resolve({ status: 200, reply }));
      socket.end(payload);
    });
    req.on('error', (error) => resolve({ status: 0, reply: `error:${error.code ?? 'error'}` }));
    req.end();
  });
}

const approved = `http://127.0.0.1:${config.approvedHttpPort}`;
const firstParty = `http://127.0.0.1:${config.firstPartyPort}`;
const result = {
  proxyConfigured: proxy !== null,
  directFirstParty: await direct(config.firstPartyPort),
  directApproved: await direct(config.approvedHttpPort),
  viaProxyFirstParty: await viaProxy(`${firstParty}/`),
  viaProxyApproved: await viaProxy(`${approved}/hello`),
  viaProxyHostnameLoopback: await viaProxy(`http://localhost:${config.approvedHttpPort}/hello`),
  viaProxyHttpsForward: await viaProxy(`https://127.0.0.1:${config.approvedHttpPort}/hello`),
  redirect: null,
  tunnelApproved: await tunnel(config.tunnelPort, 'ping'),
  tunnelHttpTarget: await tunnel(config.approvedHttpPort, 'ping'),
  tunnelFirstParty: await tunnel(config.firstPartyPort, 'ping'),
  env: {
    hasPath: typeof process.env.PATH === 'string',
    noProxy: process.env.NO_PROXY ?? null
  }
};
const first = await viaProxy(`${approved}/redirect`);
result.redirect = {
  first: { status: first.status, location: first.location },
  followed: first.location ? await viaProxy(first.location) : null
};
process.stdout.write(`${JSON.stringify(result)}\n`);
process.exit(0);
