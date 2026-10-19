// Run against the live, dedicated office-agent-browser.mjs environment.
// The Word delivery must come from an actual Agent run; other native fixtures
// are prepared through the real Office API. No Agent responses are substituted.
/* global FormData, File */
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { createHash, randomBytes } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const evidence = resolve(process.env.KEECO_OFFICE_EVIDENCE || '.local/office-snapshot-evidence-v8');
const context = JSON.parse(await readFile(resolve(evidence, 'browser.private.json'), 'utf8'));
const environment = JSON.parse(await readFile(resolve(evidence, 'report.json'), 'utf8'));
assert.match(context.schema, /^office_agent_[a-f0-9]{16}$/);
assert.equal(environment.schema, context.schema);
assert.equal(environment.cleaned, false, 'Start a fresh isolated environment first');
assert.equal(environment.directory, context.directory);
assert.ok(context.cookie.startsWith(`${environment.cookieName}=`));
const base = new URL(context.url).origin;
assert.equal(base, 'http://127.0.0.1:4329');
const sessionId = process.argv[2];
assert.match(sessionId || '', /^[a-f0-9-]{36}$/, 'Pass the real Agent session ID');
let sequence = 0;
// Request correlation only; all entity IDs are assigned by the backend.
const runMarker = randomBytes(6).toString('hex');
const http = async (method, path, body, cookie = context.cookie, raw) =>
  fetch(base + path, {
    method,
    headers: {
      cookie,
      'idempotency-key': `snapshot-read:${runMarker}:${++sequence}`,
      ...(raw ? {} : { 'content-type': 'application/json' })
    },
    ...(method === 'GET' ? {} : { body: raw ?? JSON.stringify(body) })
  });
const json = async (method, path, body, raw) => {
  const response = await http(method, path, body, context.cookie, raw);
  const result = await response.json();
  assert.ok(
    response.status >= 200 && response.status < 300,
    `${path}: ${response.status} ${JSON.stringify(result)}`
  );
  return result;
};
assert.equal((await http('GET', '/api/v1/me')).status, 200);
const office = (operation, input) =>
  json('POST', `/api/self/v1/plugins/deployment%3Akeeco.office.office/tools/${operation}`, {
    input
  });
const resourceBase = `/api/v1/sessions/${sessionId}/resource-`;
const snapshot = (resourceId, versionRef, operation = 'inspect', target) =>
  json('POST', resourceBase + 'office-view', { resourceId, versionRef, operation, ...target });
const links = (await json('GET', resourceBase + 'links')).links;
const first = links.find(
  (link) => link.relation === 'artifact_delivery' && link.versionRef === 'v1'
);
assert.ok(first, 'Create the Word with a real Agent before running this check');
const description = await json(
  'GET',
  resourceBase + `description?resourceId=${encodeURIComponent(first.resourceId)}&versionRef=v1`
);
assert.ok(description.name?.endsWith('.docx'));
assert.equal(description.documentVersion, 1);
const old = await snapshot(first.resourceId, 'v1');
const head = await office('inspect', { documentId: description.documentId });
assert.ok(head.version >= 3, 'Complete Agent edit and human continuation first');
assert.ok(JSON.stringify(old).includes('第一版：活动安排在周六下午三点。'));
assert.ok(JSON.stringify(head).includes('人工草稿：请带一本书。'));
assert.equal(old.version, 1);
assert.equal(`sha256:${old.digest}`, description.digest);
const raw = await http(
  'GET',
  resourceBase + `content?resourceId=${encodeURIComponent(first.resourceId)}&versionRef=v1`
);
assert.equal(raw.status, 200);
const bytes = Buffer.from(await raw.arrayBuffer());
assert.equal(`sha256:${createHash('sha256').update(bytes).digest('hex')}`, description.digest);
await writeFile(resolve(evidence, '历史快照-第一版.docx'), bytes);
const exported = await office('export', {
  documentId: head.documentId,
  targetVersion: head.version
});
const currentFile = await http(
  'GET',
  `/api/self/v1/agent-attachments/download?attachmentId=${exported.attachmentId}`
);
assert.equal(currentFile.status, 200);
await writeFile(
  resolve(evidence, '历史快照-当前版.docx'),
  Buffer.from(await currentFile.arrayBuffer())
);

const report = {
  word: {
    documentId: head.documentId,
    oldVersion: 1,
    currentVersion: head.version,
    oldDigest: old.digest,
    currentDigest: head.digest,
    oldBytesVerified: true
  },
  formats: {},
  rejections: {}
};
for (const [format, name, type] of [
  [
    'pptx',
    '三页读书会介绍.pptx',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation'
  ],
  ['xlsx', '读书会预算.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
  ['pdf', '两页活动说明.pdf', 'application/pdf']
]) {
  const form = new FormData();
  form.append(
    'file',
    new File([await readFile(`/tmp/workbuddy-word-loop-20261016/${name}`)], name, { type })
  );
  const attachment = await json('POST', '/api/self/v1/agent-attachments', undefined, form);
  const opened = await office('open', { attachmentId: attachment.id });
  const initial = await office('inspect', { documentId: opened.documentId });
  const resourceId = `document:${opened.documentId}`;
  const link = (versionRef) =>
    json('POST', resourceBase + 'links', {
      relation: 'artifact_delivery',
      resourceId,
      versionRef,
      sourceRef: `human:snapshot-fixture:${format}:${versionRef}`,
      audience: 'owner'
    });
  await link('v1');
  let saved = initial;
  let target;
  if (format === 'pptx') {
    const slide = initial.result.inspect.slides[0];
    const element = slide.elements.find(
      (item) => item.kind === 'shape' && item.text && item.capability === 'editableVerified'
    );
    assert.ok(element);
    saved = await office('transact', {
      documentId: opened.documentId,
      baseVersion: initial.version,
      baseDigest: initial.digest,
      commands: [
        {
          type: 'replaceText',
          elementId: element.elementId,
          expectedText: element.text,
          text: '第二版当前标题'
        }
      ]
    });
    target = { slideId: slide.slideId };
    const historical = await snapshot(resourceId, 'v1', 'render', target);
    const live = await office('render', { documentId: opened.documentId, ...target });
    assert.equal(historical.version, 1);
    assert.equal(historical.digest, initial.digest);
    assert.ok(!historical.result.svg.includes('第二版当前标题'));
    assert.ok(live.result.svg.includes('第二版当前标题'));
  } else if (format === 'xlsx') {
    const sheetId = initial.result.inspect.sheets[0].sheetId;
    saved = await office('transact', {
      documentId: opened.documentId,
      baseVersion: initial.version,
      baseDigest: initial.digest,
      commands: [{ type: 'setTableCell', sheetId, cell: 'C4', number: 999 }]
    });
    target = { target: { sheetId, rowStart: 1, columnStart: 1, rowCount: 50, columnCount: 20 } };
    const historical = await snapshot(resourceId, 'v1', 'inspect', target);
    const live = await office('inspect', { documentId: opened.documentId, ...target });
    assert.equal(historical.version, 1);
    assert.equal(historical.digest, initial.digest);
    assert.notEqual(
      historical.result.inspect.sheets[0].cells.find((cell) => cell.cell === 'C4')?.rawValue,
      '999'
    );
    assert.equal(
      live.result.inspect.sheets[0].cells.find((cell) => cell.cell === 'C4')?.rawValue,
      '999'
    );
  } else {
    const historical = await snapshot(resourceId, 'v1');
    assert.equal(historical.result.inspect.pageCount, 2);
    const download = await http(
      'GET',
      resourceBase + `content?resourceId=${encodeURIComponent(resourceId)}&versionRef=v1`
    );
    assert.equal(download.status, 200);
    assert.equal(
      createHash('sha256')
        .update(Buffer.from(await download.arrayBuffer()))
        .digest('hex'),
      initial.digest
    );
  }
  if (saved.version > 1) await link(`v${saved.version}`);
  const after = await office('inspect', { documentId: opened.documentId });
  assert.equal(after.version, saved.version);
  assert.equal(after.digest, saved.digest);
  report.formats[format] = {
    resourceId,
    documentId: opened.documentId,
    oldVersion: 1,
    headVersion: after.version,
    digest: after.digest,
    unchangedBySnapshot: true
  };
}

for (const [key, body, expected] of [
  [
    'writeOperation',
    { resourceId: first.resourceId, versionRef: 'v1', operation: 'transact' },
    400
  ],
  [
    'forgedVersion',
    {
      resourceId: first.resourceId,
      versionRef: 'v1',
      operation: 'inspect',
      targetVersion: head.version
    },
    400
  ],
  [
    'forgedDocument',
    {
      resourceId: first.resourceId,
      versionRef: 'v1',
      operation: 'inspect',
      documentId: context.word.documentId
    },
    400
  ],
  [
    'unlinkedDocument',
    { resourceId: `document:${context.word.documentId}`, versionRef: 'v1', operation: 'inspect' },
    404
  ],
  [
    'unknownVersion',
    { resourceId: first.resourceId, versionRef: 'v999', operation: 'inspect' },
    404
  ]
]) {
  const response = await http('POST', resourceBase + 'office-view', body);
  assert.equal(response.status, expected, key);
  report.rejections[key] = response.status;
}
const peer = await http('POST', '/api/v1/auth/register', {
  email: `snapshot-peer-${runMarker}@example.test`,
  password: 'Snapshot-peer-isolated-20261016',
  displayName: '快照权限验证'
});
assert.equal(peer.status, 201);
const peerCookie = peer.headers
  .getSetCookie()
  .find((cookie) => cookie.startsWith(environment.cookieName + '='))
  .split(';')[0];
const foreign = await http(
  'POST',
  resourceBase + 'office-view',
  { resourceId: first.resourceId, versionRef: 'v1', operation: 'inspect' },
  peerCookie
);
assert.equal(foreign.status, 403);
report.rejections.foreignAccount = foreign.status;
const anonymous = await http(
  'POST',
  resourceBase + 'office-view',
  { resourceId: first.resourceId, versionRef: 'v1', operation: 'inspect' },
  ''
);
assert.equal(anonymous.status, 401);
report.rejections.anonymous = anonymous.status;
const final = await office('inspect', { documentId: head.documentId });
assert.equal(final.version, head.version);
assert.equal(final.digest, head.digest);
report.passed = true;
await writeFile(resolve(evidence, 'snapshot-read-result.json'), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report));
