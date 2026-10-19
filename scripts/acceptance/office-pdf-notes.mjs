// The human/real-Agent/human PDF loop must be completed in the browser first.
// All subsequent mutation checks use another disposable PDF in that TEST schema.
/* global File, FormData */
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { createHash, randomBytes } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { PDFDocument, PDFName, PDFArray, PDFRawStream } from 'pdf-lib';

const evidence = resolve(
  process.env.KEECO_OFFICE_EVIDENCE || '.local/office-pdf-notes-evidence-v9'
);
const context = JSON.parse(await readFile(resolve(evidence, 'browser.private.json'), 'utf8'));
const environment = JSON.parse(await readFile(resolve(evidence, 'report.json'), 'utf8'));
assert.match(context.schema, /^office_agent_[a-f0-9]{16}$/);
assert.equal(environment.schema, context.schema);
assert.equal(environment.cleaned, false);
assert.equal(environment.directory, context.directory);
assert.ok(context.cookie.startsWith(`${environment.cookieName}=`));
const base = new URL(context.url).origin;
assert.equal(base, 'http://127.0.0.1:4329');
const sessionId = process.argv[2];
const documentId = process.argv[3];
for (const id of [sessionId, documentId]) assert.match(id || '', /^[a-f0-9-]{36}$/);
const marker = randomBytes(6).toString('hex'); // request correlation, never an entity ID
let sequence = 0;
const http = (method, path, body, key, cookie = context.cookie, raw) =>
  fetch(base + path, {
    method,
    headers: {
      cookie,
      'idempotency-key': key || `pdf-notes:${marker}:${++sequence}`,
      ...(raw ? {} : { 'content-type': 'application/json' })
    },
    ...(method === 'GET' ? {} : { body: raw ?? JSON.stringify(body) })
  });
const json = async (method, path, body, key, raw) => {
  const r = await http(method, path, body, key, context.cookie, raw);
  const result = await r.json();
  assert.ok(r.ok, `${path}: ${r.status} ${JSON.stringify(result)}`);
  return result;
};
const toolPath = (operation) =>
  `/api/self/v1/plugins/deployment%3Akeeco.office.office/tools/${operation}`;
const office = (operation, input, key) => json('POST', toolPath(operation), { input }, key);
const inspect = (id) => office('inspect', { documentId: id });
const exportBytes = async (id, version) => {
  const head = await inspect(id);
  const exported =
    version === head.version
      ? await office('export', { documentId: id, targetVersion: version })
      : (await office('render', { documentId: id, targetVersion: version })).result.preview;
  const r = await http(
    'GET',
    `/api/self/v1/agent-attachments/download?attachmentId=${exported.attachmentId}`
  );
  assert.equal(r.status, 200);
  return Buffer.from(await r.arrayBuffer());
};
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
async function nativeState(bytes) {
  const pdf = await PDFDocument.load(bytes, { updateMetadata: false });
  return pdf.getPages().map((page) => {
    const object = page.node.lookup(PDFName.of('Contents'));
    const streams =
      object instanceof PDFArray
        ? object.asArray().map((ref) => pdf.context.lookup(ref))
        : [object];
    assert.ok(streams.every((stream) => stream instanceof PDFRawStream));
    return {
      contents: streams.map((stream) => sha(stream.getContents())),
      resources: sha(Buffer.from(page.node.Resources().toString())),
      box: page.getMediaBox(),
      rotation: page.getRotation().angle,
      notes: (page.node.Annots()?.asArray() || []).map((ref) => {
        const dict = pdf.context.lookup(ref);
        return {
          type: dict.get(PDFName.of('Subtype')).toString(),
          text: dict.lookup(PDFName.of('Contents')).decodeText(),
          name: dict.lookup(PDFName.of('NM'))?.decodeText(),
          rect: dict
            .lookup(PDFName.of('Rect'))
            .asArray()
            .map((value) => value.asNumber())
        };
      })
    };
  });
}
const head = await inspect(documentId);
assert.equal(head.version, 4, 'Finish the real human/Agent/human loop first');
const expected = [
  '请提前准备一段喜欢的摘录，并带上纸笔。',
  '人工补充：请带上纸笔，并提前十分钟到场。'
];
assert.deepEqual(
  head.result.inspect.pages[1].annotations.map((note) => note.text),
  expected
);
const original = await readFile(resolve(evidence, 'WorkBuddy-原生批注.pdf'));
const baseline = await nativeState(original);
const revisions = [];
for (let version = 1; version <= 4; version++) {
  const bytes = await exportBytes(documentId, version);
  const native = await nativeState(bytes);
  assert.equal(native.length, 2);
  for (const [index, page] of native.entries()) {
    assert.deepEqual(
      page.contents,
      baseline[index].contents,
      `v${version} page ${index + 1} content`
    );
    assert.equal(page.resources, baseline[index].resources);
    assert.deepEqual(page.box, baseline[index].box);
    assert.equal(page.rotation, 0);
  }
  assert.equal(native[0].notes.length, 0);
  assert.equal(native[1].notes.length, version === 1 ? 1 : 2);
  if (version === 2)
    assert.deepEqual(
      native[1].notes.map((note) => note.text),
      ['请提前准备一段喜欢的摘录。', '人工补充：请带上纸笔。']
    );
  if (version === 3)
    assert.deepEqual(
      native[1].notes.map((note) => note.text),
      [expected[0], '人工补充：请带上纸笔。']
    );
  if (version === 4) {
    assert.deepEqual(
      native[1].notes.map((note) => note.text),
      expected
    );
    assert.match(
      native[1].notes[1].name,
      /^[a-f0-9]{8}-[a-f0-9]{4}-7[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/
    );
    assert.equal(sha(bytes), head.digest);
    await writeFile(resolve(evidence, '两页活动说明-完成.pdf'), bytes);
  }
  revisions.push({ version, digest: sha(bytes), native });
}
const items = (await json('GET', `/api/v1/sessions/${sessionId}/items?limit=1000`)).items;
const calls = items
  .filter((item) => item.kind === 'call' && item.payload.tool === 'session.office')
  .map((item) => ({
    status: item.payload.status,
    inputSeq: item.payload.answeringInputSeq,
    ...JSON.parse(item.payload.detail)
  }));
const written = calls.filter(
  (call) => call.status === 'succeeded' && JSON.parse(call.parameters).operation === 'transact'
);
assert.equal(written.length, 1);
const writeInput = JSON.parse(written[0].parameters).arguments;
assert.equal(writeInput.documentId, documentId);
assert.equal(writeInput.baseVersion, 2);
assert.deepEqual(writeInput.commands, [
  { page: 2, text: expected[0], type: 'setPdfNote', annotationId: '12R' }
]);
const receipt = JSON.parse(written[0].output);
assert.equal(receipt.version, 3);
assert.equal(receipt.metadata.partial, true);
assert.equal(receipt.metadata.pages[0].annotations.length, 1);
assert.ok(!written[0].output.includes('人工补充'));
assert.equal(receipt.cordisScope.loaded, true);
await writeFile(resolve(evidence, 'agent-office-receipts.json'), JSON.stringify(calls, null, 2));

const form = new FormData();
form.append('file', new File([original], 'PDF事务验证.pdf', { type: 'application/pdf' }));
const attachment = await json('POST', '/api/self/v1/agent-attachments', undefined, undefined, form);
let clone = await office('open', { attachmentId: attachment.id });
assert.notEqual(clone.documentId, documentId);
const rotate = {
  documentId: clone.documentId,
  baseVersion: clone.version,
  baseDigest: clone.digest,
  commands: [{ type: 'rotatePdfPage', page: 2, degrees: 90 }]
};
const rotationKey = `pdf-notes:${marker}:rotate`;
const saved = await office('transact', rotate, rotationKey);
assert.equal(saved.version, 2);
assert.deepEqual(await office('transact', rotate, rotationKey), saved);
let current = await inspect(clone.documentId);
assert.equal(current.result.inspect.pages[1].rotation, 90);
const rotated = await nativeState(await exportBytes(clone.documentId, 2));
assert.equal(rotated[1].rotation, 90);
for (const [index, page] of rotated.entries())
  assert.deepEqual(page.contents, baseline[index].contents);
const rejected = {};
const reject = async (label, operation, input) => {
  const r = await http('POST', toolPath(operation), { input });
  const body = await r.json();
  assert.ok(!r.ok, `${label} must fail`);
  rejected[label] = { status: r.status, body };
};
await reject('staleWrite', 'transact', rotate);
await reject('staleUndo', 'undo', {
  documentId: clone.documentId,
  baseVersion: 1,
  baseDigest: clone.digest
});
await reject('missingBaseline', 'transact', {
  documentId: clone.documentId,
  commands: rotate.commands
});
await reject('atomicFailedBatch', 'transact', {
  documentId: clone.documentId,
  baseVersion: saved.version,
  baseDigest: saved.digest,
  commands: [
    { type: 'addPdfNote', page: 2, xPt: 30, yPt: 30, text: '不得部分提交' },
    { type: 'rotatePdfPage', page: 99, degrees: 90 }
  ]
});
current = await inspect(clone.documentId);
assert.equal(current.version, 2);
assert.equal(current.digest, saved.digest);
clone = await office('undo', {
  documentId: clone.documentId,
  baseVersion: 2,
  baseDigest: saved.digest
});
assert.equal(clone.version, 3);
assert.equal(clone.digest, sha(original));
const removed = await office('transact', {
  documentId: clone.documentId,
  baseVersion: clone.version,
  baseDigest: clone.digest,
  commands: [{ type: 'removePdfNote', page: 2, annotationId: '12R' }]
});
assert.equal(removed.version, 4);
const noNotes = await nativeState(await exportBytes(clone.documentId, 4));
assert.equal(noNotes[1].notes.length, 0);
for (const [index, page] of noNotes.entries())
  assert.deepEqual(page.contents, baseline[index].contents);
const final = await inspect(documentId);
assert.equal(final.version, 4);
assert.equal(final.digest, head.digest);
const anonymous = await http('POST', toolPath('inspect'), { input: { documentId } }, undefined, '');
assert.equal(anonymous.status, 401);
rejected.anonymous = { status: anonymous.status };
const peer = await http('POST', '/api/v1/auth/register', {
  email: `pdf-peer-${marker}@example.test`,
  password: 'Pdf-peer-isolated-20261016',
  displayName: 'PDF 权限验证'
});
assert.equal(peer.status, 201);
const peerCookie = peer.headers
  .getSetCookie()
  .find((value) => value.startsWith(environment.cookieName + '='))
  .split(';')[0];
const foreign = await http(
  'POST',
  toolPath('inspect'),
  { input: { documentId } },
  undefined,
  peerCookie
);
assert.ok([403, 404].includes(foreign.status));
const foreignBody = await foreign.json();
assert.ok(!JSON.stringify(foreignBody).includes(expected[0]));
rejected.foreignAccount = { status: foreign.status, body: foreignBody };
const report = {
  passed: true,
  sessionId,
  documentId,
  digest: head.digest,
  revisions,
  actualAgentWrite: {
    input: writeInput,
    version: receipt.version,
    cordisScope: receipt.cordisScope
  },
  partialReplyMisinterpretationObserved: true,
  readonlyPageRecheckCompleted: calls.some(
    (call) =>
      call.inputSeq === 3 &&
      call.status === 'succeeded' &&
      JSON.parse(call.parameters).operation === 'inspect'
  ),
  checks: {
    pageContentStreamsUnchanged: true,
    pageResourcesUnchanged: true,
    rotation: true,
    removal: true,
    undo: true,
    idempotentReplay: true
  },
  rejected
};
await writeFile(resolve(evidence, 'pdf-notes-result.json'), JSON.stringify(report, null, 2));
console.log(
  JSON.stringify({
    passed: true,
    documentId,
    version: final.version,
    digest: final.digest,
    checks: report.checks,
    rejected: Object.keys(rejected)
  })
);
