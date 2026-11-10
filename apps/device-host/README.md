# @keeco/device-host

Restricted-device / wearable-IoT gateway host (A05, design E/07).

This workspace is the **small** host: unlike the desktop host it has no
business runtime, no Cordis Context, no agent execution and no authority of
its own. It exposes exactly four things to a paired device:

- a negotiated capability set (`collect` sensors, `actions`, event `streams`)
  whose limits can only narrow the hard ceilings in `src/protocol.ts`;
- finite collection (`collect`), always clamped to the negotiated window and
  sample count, with a `truncated` flag when the ceiling cut the request;
- allowlisted, parameter-validated, per-minute-throttled actions;
- a bounded, TTL-scoped event buffer flushed by the gateway, where expired
  events are dropped and counted instead of delivered late, with device
  sequence de-duplication and reordering available through
  `DeviceEventSequencer` (see below).

Everything else is refused by the op allowlist. A device that fails the
pairing handshake or exceeds the line limit is disconnected.

## Status

Source only, **unverified**. Per the workspace development rule, no tests,
builds or services are run during development; unified isolated verification
happens only after A01 publishes `verification-authorized` in `gate.md`.
`apps/device-host/package.json` and tsconfig/references registration are
A01-owned; this workspace deliberately ships no simulated device or
placeholder sensor so a deployment cannot mistake fixture data for a real
connection. No wearable/IoT hardware, firmware image or vendor SDK is
present, so no real-device behavior is verified; the checklist below is
written down, not executed.

## Wiring

The gateway supplies the ports:

```ts
const server = await DeviceHostServer.start({
  capabilities, // declared by the gateway's model support
  pairing: { verify }, // constant-time, account-scoped
  sensors: { read }, // returns at most maxSamples readings
  actions: { execute }, // re-validates params against its schema
  transport: { socketPath } | { port } // loopback TCP or 0600 Unix socket
});
```

`DeviceSession` is transport-free and can be driven directly by an embedded
adapter (for example a gateway process that receives frames over BLE/Wi-Fi and
calls `handle()`); `DeviceHostServer` is the Node socket transport.

For non-socket links there is `attachGatewayLink(session, { send })`:

```ts
const session = new DeviceSession({ capabilities, pairing, sensors, actions });
const link = attachGatewayLink(session, {
  send: (line) => mqtt.publish(topic, line), // one reply line per call
  maxFrameBytes: 32 * 1024
});
mqtt.on('message', (_topic, payload) => link.receiveFrame(payload));
```

Frames may be split or batched; requests dispatch in arrival order. A new
link always needs a new session and a fresh hello/negotiate — reconnects never
inherit a previous session's authorization. Oversized incomplete tails close
the link. The adapter imports no drivers, starts no process and holds no
execution authority; sensors/actions remain injected ports.

## Event sequencing (dedup / reorder / bounded latency)

A lossy or reordering link (BLE, MQTT, store-and-forward firmware) delivers
the same reading twice or out of order. `DeviceEventSequencer` turns a
device-assigned `seq` per stream into one strictly increasing, de-duplicated
release order for `DeviceSession.pushEvent`:

```ts
const sequencer = new DeviceEventSequencer({
  maxDelayMs: 250, // longest a reading may wait for a missing predecessor
  now: () => clock.now(), // injected; the sequencer schedules nothing
  release: (event) => session.pushEvent(event.kind, event.payload).accepted
});
sequencer.push({ kind: 'heart_rate', seq: 7, payload: '{"bpm":61}' });
sequencer.sweep(); // call from the flush path / timer; skips holes past maxDelayMs
```

- a seq at or below the stream watermark, or one already held, is a duplicate:
  counted, never delivered, and a late arrival cannot reopen a skipped gap;
- gaps are closed only on the bounded-wait or bounded-memory path
  (`maxPendingPerStream`), and the missing seqs are counted as `skipped`;
- a seq further than `maxAhead` beyond the watermark is refused instead of
  dragging the watermark to a device-chosen value;
- a sink that returns `false` or throws counts as `refused`, never `delivered`;
- held events are released in `seq` order and carry `delayedMs` so the gateway
  can log actual link latency.

The module imports no drivers, owns no buffer and starts no timer; the
session's TTL buffer, capability check and flush remain the only sink.

## Real-device acceptance checklist (not executed)

No wearable/IoT hardware or firmware exists in this workspace, so none of
these can be claimed. They become the manual matrix once real models are
provided:

- pairing: valid/invalid/revoked credential, credential rotation, one device
  per session;
- power loss and reconnect: a new link must re-hello/negotiate; buffered
  events past TTL are dropped and counted, never delivered late;
- transport: BLE MTU splitting (frames arrive split), Wi-Fi/MQTT batching,
  overlay size limits on the incomplete tail;
- limits: collect window/sample clamping, action allowlist and per-minute
  throttle under adversarial bursts;
- firmware update: a device that changes model/firmware re-negotiates and
  cannot widen the host's declared ceilings.

## Non-goals

- No cloud identity, sync or authority migration here; those are B/C-phase
  contracts owned by A01/A03.
- No device firmware, no real sensor drivers, no production pairing records.
  Where a device action maps to an existing capability (for example a
  Browser/Computer-use port), the gateway supplies that port; this workspace
  never duplicates a driver.
- No second runtime: this host never starts an agent engine or an API server.
