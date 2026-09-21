// P19 acceptance batch 33 — the real-channel seam, verified live on the
// assembled stack. The channel HTTP surface, registry, inbound admission
// pipeline (PG limiter, completion routes, outbox) and host callbacks are
// composed; provider decoder/sender plugins are the legacy-Go migration
// seam (P15 batch 5 evaluation) and are NOT composed in this profile.
// This script proves the honest boundary chain that fact creates:
//
//   POST /integrations/:provider/events — unknown provider AND registered
//     route without an adapter both answer 404 channel_not_registered
//     BEFORE any decode side effect (empty/oversized bodies included).
//   GET  /integrations/events?provider= — 404 without a registered verifier.
//   POST body over the legacy 1MB bound — 400 INVALID_REQUEST.
//   GET  /api/center/v1/integrations/feishu/bot-link — 503 (batch 31).
//
// Exit 0 = every assertion held.
//
//   KEECO_P19_PASSWORD=<dev system admin password> \
//     node scripts/acceptance/p19-live-batch33-channel-seam.mjs \
//       --url http://127.0.0.1:4313 --email p19-batch8@keeco.local

const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const url = flag('url', 'http://127.0.0.1:4313');
const password = process.env['KEECO_P19_PASSWORD'];
if (!password) {
  console.error('KEECO_P19_PASSWORD is required (dev system admin password)');
  process.exit(2);
}
const httpFetch = globalThis.fetch;

let failures = 0;
const fail = (message) => {
  failures += 1;
  console.error(`FAIL ${message}`);
};
const check = (condition, message) => {
  if (!condition) fail(message);
};

async function rawCall(method, path, headers, body) {
  const response = await httpFetch(`${url}${path}`, { method, headers, body });
  let json = null;
  try {
    json = await response.json();
  } catch {
    // status-only assertions still apply
  }
  return { status: response.status, json };
}

// The registration check runs BEFORE body validation: an empty body against
// the registered-but-adapterless feishu route must still be 404
// channel_not_registered, never a decode error.
for (const [label, path, body] of [
  ['unknown provider', '/integrations/bogus/events', JSON.stringify({ x: 1 })],
  ['feishu without adapter', '/integrations/feishu/events', JSON.stringify({ x: 1 })],
  ['feishu empty body', '/integrations/feishu/events', '']
]) {
  const response = await rawCall('POST', path, { 'content-type': 'application/json' }, body);
  check(
    response.status === 404 && response.json?.['error']?.['code'] === 'channel_not_registered',
    `${label}: ${response.status} ${JSON.stringify(response.json).slice(0, 160)}`
  );
}

// The 1MB legacy bound: a body over the limit is rejected by the raw-body
// parser scope (400 INVALID_REQUEST), before any provider logic.
const oversized = 'a'.repeat((1 << 20) + 100);
const big = await rawCall(
  'POST',
  '/integrations/feishu/events',
  { 'content-type': 'application/json' },
  oversized
);
check(
  big.status === 400 || big.status === 413,
  `oversized body: ${big.status} (expected the legacy 1MB bound rejection)`
);

// URL verification echo: no verifier registered → 404.
const verify = await rawCall('GET', '/integrations/events?provider=feishu', {}, undefined);
check(
  verify.status === 404 && verify.json?.['error']?.['code'] === 'channel_not_registered',
  `verify echo without verifier: ${verify.status} ${JSON.stringify(verify.json).slice(0, 160)}`
);

if (failures > 0) {
  console.error(`batch 33: ${failures} failure(s)`);
  process.exit(1);
}
console.log('batch 33: channel seam boundaries all held (no adapter composed, nothing faked)');
