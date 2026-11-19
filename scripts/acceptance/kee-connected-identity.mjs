// Read-only operator check on the running personal-local host. Optional grant IDs
// must belong to the intended real paired device or enterprise workspace.
import assert from 'node:assert/strict';
import { createHash, createPublicKey, randomBytes, verify } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { parseArgs } from 'node:util';
import { readKeePages, keeReadMessage } from '@keeco/contracts';

const { values } = parseArgs({
  options: {
    origin: { type: 'string', default: 'http://127.0.0.1:4310' },
    'device-grant': { type: 'string' },
    'enterprise-grant': { type: 'string' },
    session: { type: 'string' },
    'expected-kee': { type: 'string' }
  }
});
const origin = new URL(values.origin).origin;
assert(
  ['127.0.0.1', 'localhost', '[::1]'].includes(new URL(origin).hostname),
  'Run on the device that owns this personal-local host.'
);
assert.equal(new URL(values.origin).origin, values.origin, 'Supply the origin only.');
async function request(path, body, cookie = '') {
  const response = await fetch(origin + '/api/v1' + path, {
    method: body === undefined ? 'GET' : 'POST',
    redirect: 'error',
    headers: {
      origin,
      cookie,
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      ...(path === '/auth/local-host' ? { 'x-keeco-local-bootstrap': '1' } : {})
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) })
  });
  assert(response.ok, path + ' returned ' + response.status);
  return response;
}
const auth = await request('/auth/local-host', {});
const cookie = auth.headers
  .getSetCookie()
  .map((h) => h.split(';')[0])
  .join('; ');
const get = async (path, body) => (await request(path, body, cookie)).json();
const [home, identity, activity, pin, sync, directory] = await Promise.all([
  get('/kee/home'),
  get('/kee/identity'),
  get('/kee/connections/activity'),
  get('/kee/home-source'),
  get('/kee/sync'),
  get('/connectors/devices/lan/sessions-list', { kee: true })
]);
assert.equal(identity.id, home.subjectId);
const ownCard = pin.source?.identity ?? activity.identity;
assert.equal(ownCard.split('.')[0], identity.id);
assert.equal(
  createPublicKey({
    key: Buffer.from(ownCard.split('.')[1], 'base64url'),
    format: 'der',
    type: 'spki'
  }).asymmetricKeyType,
  'ed25519'
);
const modes = { self: 0, 'represent-owner': 0 };
for (const row of home.activity) {
  if (row.observation) assert.equal(row.observation.subjectId, identity.id);
  if (!row.delivery) continue;
  assert.equal(row.delivery.executorId, identity.id);
  assert.equal(row.delivery.authorityId, row.observation?.authorityId);
  assert.equal(row.delivery.mode === 'self', !row.observation.representedUserId);
  modes[row.delivery.mode]++;
}
const result = {
  local: {
    subjectId: identity.id,
    reviewAttempts: home.activity.length,
    deliveriesWithAuthority: modes,
    reviewsWithoutObservationProof: home.activity.filter((r) => !r.observation).length,
    conversationOperations: activity.runtime?.length ?? 0,
    syncSubscriptions: sync.subscriptions.length,
    confirmedEnterpriseOperations: activity.outbound.filter((r) => r.receipt).length
  },
  availableGroups: directory.groups.filter((g) => g.state === 'available').length,
  device: 'not checked',
  enterprise: 'not checked'
};
const expectedCard = values['expected-kee'] ?? ownCard;
assert.equal(
  expectedCard.split('.').length,
  2,
  'Use the full public Kee identity when selecting another source.'
);
const expected = expectedCard.split('.')[0];
for (const transport of ['device', 'enterprise']) {
  const grantId = values[transport + '-grant'];
  if (!grantId) continue;
  const choices = directory.groups
    .filter((g) => g.state === 'available')
    .flatMap((g) =>
      g.sessions
        .filter(
          (s) =>
            s.grantId === grantId &&
            s.actions.includes('kee.read') &&
            (!values.session || s.id === values.session)
        )
        .map((s) => ({
          targetDeviceId: g.deviceId,
          pairingId: s.pairingId ?? g.pairingId,
          grantId,
          sessionId: s.id
        }))
    );
  assert.equal(
    choices.length,
    1,
    'Select one currently authorized session for ' + transport + ' (use --session if needed).'
  );
  const target = choices[0],
    challenge = randomBytes(16).toString('hex');
  const response = await get('/connectors/devices/lan/sessions-request', {
    version: 1,
    ...target,
    method: 'GET',
    path: '/api/v1/sessions/' + target.sessionId + '/kee',
    query: { challenge }
  });
  assert.equal(response.status, 200);
  assert.equal(response.transport, transport);
  const { proof, ...manifest } = response.body;
  const document = manifest.pages
    ? await readKeePages(manifest.pages, async (digest, part) => {
        const r = await get('/connectors/devices/lan/sessions-request', {
          version: 1,
          ...target,
          method: 'GET',
          path: '/api/v1/sessions/' + target.sessionId + '/kee',
          query: { digest, part: String(part) }
        });
        assert.equal(r.status, 200);
        assert.equal(r.transport, transport);
        return r.body.data;
      })
    : manifest;
  assert.equal(document.subjectId, expected);
  assert.equal(document.identity.split('.')[0], expected);
  assert.equal(document.identity, expectedCard);
  if (transport === 'device') {
    const key = createPublicKey({
      key: Buffer.from(document.identity.split('.')[1], 'base64url'),
      format: 'der',
      type: 'spki'
    });
    assert(
      verify(
        null,
        Buffer.from(keeReadMessage(challenge, target, manifest)),
        key,
        Buffer.from(proof, 'base64url')
      )
    );
    result.device = {
      subjectId: expected,
      grantId,
      sessionId: target.sessionId,
      signed: true,
      sharedJudgments: document.events.length,
      memoryRevision: document.memory?.revision ?? null
    };
  } else {
    const ownReceipts = document.records.filter((r) => r.subjectId === expected);
    for (const r of ownReceipts) {
      assert.equal(r.record.identity, expectedCard);
      assert.equal(r.sessionId, target.sessionId);
      assert.equal(r.grantId, r.record.target.grantId);
      assert(
        r.grantRevision > 0 &&
          r.membershipId &&
          r.membershipRevision >= 0 &&
          r.membershipRevision !== null
      );
      assert.equal(r.mode, r.record.mode);
      assert.equal(r.mode === 'self', r.representedUserId === null);
    }
    const copies = [];
    for (const ref of document.snapshots.filter((s) => s.subjectId === expected)) {
      assert.equal(ref.sessionId, target.sessionId);
      assert(Number.isInteger(ref.parts) && ref.parts > 0 && ref.parts <= 1024);
      const parts = [];
      for (let part = 0; part < ref.parts; part++) {
        const reply = await get('/connectors/devices/lan/sessions-request', {
          version: 1,
          ...target,
          method: 'GET',
          path: '/api/v1/sessions/' + target.sessionId + '/kee/snapshot',
          query: { stream: ref.stream, revision: String(ref.revision), part: String(part) }
        });
        assert.equal(reply.status, 200);
        assert.equal(reply.transport, transport);
        assert(typeof reply.body.data === 'string' && reply.body.data.length <= 12000);
        parts.push(Buffer.from(reply.body.data, 'base64url'));
      }
      const raw = Buffer.concat(parts);
      assert.equal(createHash('sha256').update(raw).digest('hex'), ref.digest);
      const copy = JSON.parse(
        gunzipSync(raw, { maxOutputLength: 16 * 1024 * 1024 }).toString('utf8')
      );
      assert.equal(copy.identity, expectedCard);
      assert.equal(copy.subjectId, expected);
      assert.equal(copy.sessionId, ref.sourceSession);
      assert(Array.isArray(copy.events) && Array.isArray(copy.activity));
      copies.push({
        revision: ref.revision,
        judgments: copy.events.filter((e) => e.state === 'participated').length,
        memoryRevision: copy.memory?.revision ?? null
      });
    }
    result.enterprise = {
      subjectId: expected,
      grantId,
      sessionId: target.sessionId,
      confirmedReceipts: ownReceipts.length,
      actingModes: [...new Set(ownReceipts.map((r) => r.mode))],
      privateSyncVersions: copies.map((c) => c.revision),
      verifiedCopies: copies
    };
  }
}
console.log(JSON.stringify(result, null, 2));
