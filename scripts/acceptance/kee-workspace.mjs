// Exercise the running personal development host through the same local-owner HTTP API as the UI.
// prepare creates or reopens three named development sessions. Use their timelines to record
// both decisions and correct the first one. verify checks only those host-issued references.
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';

const [mode, address, records] = process.argv.slice(2);
if (!['prepare', 'verify'].includes(mode) || !address || !records)
  throw new Error(
    'Usage: node scripts/acceptance/kee-workspace.mjs prepare|verify <development-origin> <private-evidence-file>'
  );
const origin = new URL(address).origin;
assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(new URL(origin).hostname));
const login = await fetch(origin + '/api/v1/auth/local-host', {
  method: 'POST',
  headers: { origin, 'content-type': 'application/json', 'x-keeco-local-bootstrap': '1' },
  body: '{}'
});
assert.equal(login.status, 200);
const cookie = login.headers
  .getSetCookie()
  .map((line) => line.split(';')[0])
  .join('; ');
assert.ok(cookie);
async function api(path, data) {
  const res = await fetch(origin + path, {
    headers: {
      cookie,
      origin,
      ...(data === undefined ? {} : { 'content-type': 'application/json' })
    },
    ...(data === undefined ? {} : { method: 'POST', body: JSON.stringify(data) })
  });
  assert.ok(res.ok, path + ' HTTP ' + res.status);
  return res.json();
}
const model = await api('/api/self/v1/models/default');
assert.equal(model.available, true, 'The development host needs its configured default model.');
const configured = (await api('/api/v1/models?scope=own')).data.find(
  (entry) => entry.id === model.effectiveModelId
);
assert.match(
  configured?.upstreamModelId ?? '',
  /^glm-5\.3(?:$|-)/i,
  'Select a configured GLM-5.3 model in the development host.'
);
const current = await api('/api/v1/me');
assert.equal(current.kind, 'local-owner');
const prior = '开发走查样例：发布定在周三上午十点，需停机三十分钟。';
const after = '开发走查样例更正：发布改在周四晚上八点滚动进行，全程保持在线。';
const notice = '开发走查样例：投影仪仅在周三上午借出。';
const feed = async (id) =>
  (await api('/api/v1/kee/events' + (id ? '?sessionId=' + id : ''))).events;
const items = async (id) => (await api('/api/v1/sessions/' + id + '/items')).items;
if (mode === 'prepare') {
  const create = async (key, title, note) => {
    const { sessionId } = await api('/api/v1/sessions', {
      commandKey: 'kee-workspace-dev-review-v1-' + key,
      title
    });
    const detail = await api('/api/v1/sessions/' + sessionId);
    assert.equal(detail.session.title, title);
    if (
      note &&
      !(await items(sessionId)).some((i) => i.kind === 'user_message' && i.payload?.text === note)
    ) {
      const draft = await api('/api/v1/session-drafts', { sessionId });
      await api('/api/v1/session-inputs', {
        sessionId,
        submissionToken: draft.submissionToken,
        kind: 'context',
        text: note,
        discussionPolicyRevision: detail.session.policyRevision
      });
    }
    return sessionId;
  };
  const work = await create('rollout', 'Kee 开发走查 · 发布窗口', prior);
  const receipt = await create('receipt', 'Kee 开发走查 · 设备借用', notice);
  const empty = await create('empty', 'Kee 开发走查 · 空会话');
  await writeFile(
    records,
    JSON.stringify({ origin, owner: current.ownerId, work, receipt, empty, after }, null, 2),
    { mode: 0o600 }
  );
  console.log(JSON.stringify({ work, receipt, empty, defaultModel: model.displayName }));
} else {
  const record = JSON.parse(await readFile(records, 'utf8'));
  assert.equal(record.origin, origin);
  assert.equal(record.owner, current.ownerId);
  const { work, receipt, empty } = record;
  const changes = await feed(work);
  const received = changes.find((e) => e.state === 'received' && e.evidence[0]?.quote === prior);
  const contribution = changes.find((e) => e.state === 'participated');
  assert.ok(
    received && contribution,
    'Expected the original decision and the completed comparison'
  );
  assert.equal(changes.length, 2);
  assert.equal(contribution.evidence.length, 2);
  assert.equal(contribution.evidence[0].inputId, received.evidence[0].inputId);
  assert.ok(
    prior.includes(contribution.evidence[0].quote) && after.includes(contribution.evidence[1].quote)
  );
  const timeline = (await items(work)).filter(
    (i) => i.kind === 'user_message' || i.kind === 'agent_message'
  );
  assert.deepEqual(
    timeline.map((i) => i.payload.text),
    [prior, after]
  );
  assert.deepEqual(
    (await feed(receipt)).map((e) => [e.state, e.title]),
    [['received', notice]]
  );
  assert.deepEqual(await feed(empty), []);
  assert.deepEqual(
    (await feed()).find((e) => e.id === contribution.id),
    contribution
  );
  assert.equal((await fetch(origin + '/api/v1/kee/events')).status, 401);
  await writeFile(
    records,
    JSON.stringify(
      {
        ...record,
        model: model.displayName,
        modelCatalogId: model.effectiveModelId,
        contribution,
        verifiedAt: new Date().toISOString()
      },
      null,
      2
    ),
    { mode: 0o600 }
  );
  console.log(
    'Verified private and scoped evidence, receipt-only and empty states, anonymous denial and two human timeline messages.'
  );
}
