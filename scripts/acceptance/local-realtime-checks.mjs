import assert from 'node:assert/strict';
import WebSocket from 'ws';

export async function checkLocalRealtime({ host, resourceId, request, until, check }) {
  const path = `/api/v1/interactions/${resourceId}`;
  const view = await request(host, `${path}/view`, {
    clientKind: 'web',
    presentation: {
      pointer: true,
      keyboard: true,
      touch: false,
      viewport: { width: 1280, height: 720 },
      rendersImages: true
    }
  });
  assert.ok(view.ticketRef);
  const messages = [];
  let socket;
  const connect = async () => {
    socket = new WebSocket(
      `${host.origin.replace('http:', 'ws:')}/api/v1/interactions/view`,
      'keeco.interaction-view.v1',
      { headers: { origin: host.origin, cookie: host.cookie } }
    );
    socket.on('message', (data) => messages.push(JSON.parse(String(data))));
    await new Promise((resolve, reject) => {
      socket.once('open', resolve);
      socket.once('error', reject);
    });
  };
  try {
    await connect();
    socket.send(
      JSON.stringify({ wireVersion: 1, lane: 'watch', resourceId, ticketRef: view.ticketRef })
    );
    const admission = await until('watch admission', () =>
      messages.find((m) => m.lane === 'watch_result')
    );
    assert.equal(admission.admitted, true, JSON.stringify(admission));
    const frame = await until('real browser frame', () => messages.find((m) => m.lane === 'view'));
    const bytes = await fetch(`${host.origin}${path}/frames/${encodeURIComponent(frame.dataRef)}`, {
      headers: { cookie: host.cookie, origin: host.origin }
    });
    assert.equal(bytes.status, 200, await bytes.clone().text());
    assert.ok((await bytes.arrayBuffer()).byteLength > 100);
    socket.send(
      JSON.stringify({ wireVersion: 1, lane: 'ack', resourceId, upToFrameId: frame.frameId })
    );
    check('realtime_watch_ticket_real_chromium_frame_and_ack');
    const taken = await request(host, `${path}/takeover`, {});
    assert.equal(taken.controlMode, 'human');
    await until('takeover closes old view', () => socket.readyState === WebSocket.CLOSED);
    await connect();
    const { controllerToken } = await request(host, `${path}/controller-token`, {});
    assert.ok(controllerToken);
    const observation = await request(host, `${path}/observe?modes=dom`);
    const node = observation.parts
      .flatMap((p) => p.nodes ?? [])
      .find((n) => JSON.stringify(n).includes('登记任务'));
    assert.ok(node, JSON.stringify(observation));
    const action = {
      kind: 'activate',
      target: {
        observationId: observation.observationId,
        revision: observation.revision,
        targetRef: node.ref
      }
    };
    socket.send(
      JSON.stringify({
        wireVersion: 1,
        lane: 'control',
        resourceId,
        controllerToken,
        requestKey: 'human-click',
        action
      })
    );
    const control = await until('human action', () =>
      messages.find((m) => m.requestKey === 'human-click')
    );
    assert.equal(control.execution, 'completed', JSON.stringify(control));
    const current = await request(host, `${path}/observe?modes=dom`);
    assert.match(JSON.stringify(current), /任务登记成功/);
    assert.ok(current.parts.some((part) => part.url?.endsWith('/submit')));
    check('realtime_human_takeover_control_changes_page');
    await request(host, `${path}/resume`, {});
    socket.send(
      JSON.stringify({
        wireVersion: 1,
        lane: 'control',
        resourceId,
        controllerToken,
        requestKey: 'stale-click',
        action
      })
    );
    const stale = await until('stale controller', () =>
      messages.find((m) => m.requestKey === 'stale-click')
    );
    assert.notEqual(stale.execution, 'completed');
    assert.ok(stale.errorCode, JSON.stringify(stale));
    socket.send(
      JSON.stringify({ wireVersion: 1, lane: 'watch', resourceId, ticketRef: view.ticketRef })
    );
    const refused = await until('stale watch ticket', () =>
      messages.find((m) => m.lane === 'watch_result' && m.admitted === false)
    );
    assert.ok(refused.refused);
    check('handback_rejects_old_controller_and_view_ticket');
  } finally {
    if (socket && socket.readyState !== WebSocket.CLOSED) {
      const closed = new Promise((resolve) => socket.once('close', resolve));
      socket.terminate();
      await closed;
    }
  }
}
