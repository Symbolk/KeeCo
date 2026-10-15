import assert from 'node:assert/strict';
import { verifyHumanAgentLoop } from './office-human-agent-loop.mjs';
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { ArtifactService, FsBlobStore, PgArtifactMetaStore } from '@keeco/artifacts';
import { DocumentHostAttachments } from '@keeco/execution-plane';
import { newEntityId, isEntityId } from '@keeco/ids';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { PgFileCatalog } from '../../apps/api/dist/files.js';

// A real two-page PDF with an xref table, independently readable by PDF.js.
function pdfFixture() {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R 5 0 R] /Count 2 >>'
  ];
  for (let page = 0; page < 2; page++) {
    const text = `BT /F1 24 Tf 40 100 Td (KeeCo PDF page ${page + 1}) Tj ET`;
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 300] /Contents ${4 + page * 2} 0 R /Resources << /Font << /F1 7 0 R >> >> >>`,
      `<< /Length ${Buffer.byteLength(text)} >>\nstream\n${text}\nendstream`
    );
  }
  objects.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  let source = '%PDF-1.4\n';
  const offsets = [0];
  objects.forEach((body, index) => {
    offsets.push(Buffer.byteLength(source));
    source += `${index + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = Buffer.byteLength(source);
  source += `xref\n0 ${offsets.length}\n0000000000 65535 f \n`;
  for (const offset of offsets.slice(1)) source += `${String(offset).padStart(10, '0')} 00000 n \n`;
  return Buffer.from(
    source + `trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  );
}

// Uses the production HTTP plugin boundary, real PostgreSQL revisions and blob store.
export async function verifyOfficeWorkbench({
  app,
  pool,
  actor,
  directory,
  email,
  password,
  sessionId,
  workspaceId
}) {
  // Optional, explicit export of this script's synthetic samples only. The
  // production artifact directory and all database resources remain temporary.
  const evidenceDirectory = process.env.KEECO_OFFICE_EVIDENCE_DIRECTORY
    ? resolve(process.env.KEECO_OFFICE_EVIDENCE_DIRECTORY)
    : undefined;
  const fileEvidence = [];
  async function recordFile(name, bytes, source) {
    if (!evidenceDirectory) return;
    await mkdir(evidenceDirectory, { recursive: true });
    await writeFile(resolve(evidenceDirectory, name), bytes);
    fileEvidence.push({
      name,
      sizeBytes: bytes.length,
      sha256: createHash('sha256').update(bytes).digest('hex'),
      ...source
    });
  }
  const renderer = await app.inject('/api/self/v1/files/render-html');
  assert.equal(renderer.statusCode, 200);
  assert.match(renderer.headers['content-security-policy'], /sandbox allow-scripts/);
  assert.match(renderer.headers['content-security-policy'], /connect-src 'none'/);
  assert.match(renderer.headers['content-security-policy'], /script-src-attr 'unsafe-inline'/);
  assert(!renderer.headers['content-security-policy'].includes('allow-same-origin'));
  const login = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/login',
    payload: { email, password }
  });
  assert.equal(login.statusCode, 200, login.body);
  const cookies = login.headers['set-cookie'];
  const cookie = (Array.isArray(cookies) ? cookies[0] : cookies).split(';')[0];
  let request = 0;
  async function office(operation, input, expected = 200) {
    const response = await app.inject({
      method: 'POST',
      url: `/api/self/v1/plugins/deployment%3Akeeco.office.office/tools/${operation}`,
      headers: { cookie, 'idempotency-key': `office-acceptance-${++request}` },
      payload: { input }
    });
    assert.equal(response.statusCode, expected, `${operation}: ${response.body}`);
    return response.json();
  }
  const inspect = (view) => {
    let result = view.result;
    while (result.inspect) result = result.inspect;
    return result;
  };
  async function importFile(
    name,
    bytes,
    options = {},
    expected = 200,
    key = `human-import-${++request}`
  ) {
    const form = new globalThis.FormData();
    form.append('file', new globalThis.File([new Uint8Array(bytes)], name));
    for (const [field, value] of Object.entries(options)) form.append(field, String(value));
    const encoded = new globalThis.Request('http://localhost/api/v1/files/import', {
      method: 'POST',
      body: form
    });
    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/files/import',
      headers: {
        cookie,
        'content-type': encoded.headers.get('content-type'),
        'idempotency-key': key
      },
      payload: Buffer.from(await encoded.arrayBuffer())
    });
    assert.equal(response.statusCode, expected, response.body);
    return response.json();
  }
  async function download(attachmentId) {
    const response = await app.inject({
      method: 'GET',
      url:
        '/api/self/v1/agent-attachments/download?attachmentId=' + encodeURIComponent(attachmentId),
      headers: { cookie }
    });
    assert.equal(response.statusCode, 200, response.body);
    return response.rawPayload;
  }
  const documents = {};
  // Exercise the human file-management endpoint, not the model/tool creation path.
  for (const [extension, format] of [
    ['docx', 'docx'],
    ['xlsx', 'xlsx'],
    ['pptx', 'pptx'],
    ['md', 'markdown'],
    ['txt', 'text']
  ]) {
    const name = `manual-blank.${extension}`;
    const created = await app.inject({
      method: 'POST',
      url: '/api/v1/files/operations',
      headers: { cookie },
      payload: { action: 'create-file', parentId: null, name }
    });
    assert.equal(created.statusCode, 200, created.body);
    const { id } = created.json();
    assert(isEntityId(id));
    const initial = await office('inspect', { documentId: id });
    assert.equal(initial.format, format);
    const view = inspect(initial);
    if (format === 'docx') assert(view.blocks.every((block) => block.text === ''));
    if (format === 'xlsx')
      assert(view.sheets.every((sheet) => sheet.cells.every((cell) => cell.value === '')));
    if (format === 'pptx')
      assert(view.slides.every((slide) => slide.elements.every((element) => !element.text)));
    const text = `人工新建保存 ${extension} 😀`;
    const commands =
      format === 'docx'
        ? [{ type: 'setTextBody', blockId: view.blocks[0].blockId, text }]
        : format === 'xlsx'
          ? [{ type: 'setTableCell', sheetId: view.sheets[0].sheetId, cell: 'A1', value: text }]
          : format === 'pptx'
            ? [
                {
                  type: 'setTextBody',
                  elementId: view.slides[0].elements.find((element) => /title/i.test(element.name))
                    .elementId,
                  paragraphs: [{ runs: [{ text }] }]
                }
              ]
            : [
                {
                  type: 'patchSourceRange',
                  startCharacter: 0,
                  endCharacter: 1,
                  expectedText: '\n',
                  replacement: text
                }
              ];
    let saved = await office('transact', {
      documentId: id,
      baseVersion: initial.version,
      baseDigest: initial.digest,
      commands
    });
    assert.equal(saved.version, 2);
    if (['docx', 'xlsx', 'pptx'].includes(format)) {
      saved = await verifyHumanAgentLoop({
        pool,
        actor,
        sessionId,
        workspaceId,
        office,
        saved,
        commands,
        text
      });
    }
    const reopened = await office('inspect', { documentId: id });
    assert.equal(reopened.digest, saved.digest);
    assert(JSON.stringify(inspect(reopened)).includes(text));
    const history = await office('listoperations', { documentId: id });
    assert.equal(
      history.result.operations.find((operation) => operation.resultVersion === 1).source,
      'human'
    );
    const exported = await office('export', { documentId: id, targetVersion: saved.version });
    const bytes = await download(exported.attachmentId);
    await recordFile(`human-agent-loop.${extension}`, bytes, {
      version: saved.version,
      digest: saved.digest
    });
    const reimported = await office('open', { attachmentId: exported.attachmentId });
    assert.equal(reimported.digest, saved.digest);
    const imported = await importFile(`uploaded.${extension}`, bytes);
    assert(isEntityId(imported.id));
    assert.notEqual(imported.id, id);
    assert.equal(imported.digest, saved.digest);
    assert.equal((await office('inspect', { documentId: imported.id })).digest, imported.digest);
    const collision = await importFile(`uploaded.${extension}`, bytes, {}, 409);
    assert(collision.error.details.collisions.some((entry) => entry.id === imported.id));
    const separate = await importFile(`uploaded.${extension}`, bytes, { mode: 'keep-both' });
    assert.notEqual(separate.id, imported.id);
    assert.match(separate.name, /副本/);
    // 同名「更新指定文档」：内容相同时保持版本不涨，仍指向原文档。
    const replaced = await importFile(`uploaded.${extension}`, bytes, {
      mode: 'replace',
      targetId: imported.id,
      baseVersion: imported.version,
      baseDigest: imported.digest
    });
    assert.equal(replaced.id, imported.id);
    assert.equal(replaced.version, imported.version);
    assert.equal(replaced.digest, imported.digest);
    assert.equal(replaced.replaced, true);
    // 过期基线必须拒绝，并回带最新版本供人工重新确认。
    const stale = await importFile(
      `uploaded.${extension}`,
      bytes,
      {
        mode: 'replace',
        targetId: imported.id,
        baseVersion: imported.version + 5,
        baseDigest: imported.digest
      },
      409
    );
    assert.match(stale.error.message, /新版本/);
    assert(
      stale.error.details.collisions.some(
        (entry) => entry.id === imported.id && entry.version === imported.version
      )
    );
    const repeated = await importFile(
      `receipt-${extension}.${extension}`,
      bytes,
      {},
      200,
      `receipt-import-${extension}`
    );
    assert.deepEqual(
      await importFile(
        `receipt-${extension}.${extension}`,
        bytes,
        {},
        200,
        `receipt-import-${extension}`
      ),
      repeated
    );
    await recordFile(`manual-saved.${extension}`, bytes, {
      documentId: id,
      version: saved.version,
      humanFileCreation: true,
      roundTripVerified: true
    });
  }
  const beforeInvalid = await pool.query('SELECT count(*)::int AS count FROM document_revisions');
  const invalidCreation = await app.inject({
    method: 'POST',
    url: '/api/v1/files/operations',
    headers: { cookie },
    payload: { action: 'create-file', parentId: null, name: 'unsupported.pdf' }
  });
  assert.equal(invalidCreation.statusCode, 400);
  const afterInvalid = await pool.query('SELECT count(*)::int AS count FROM document_revisions');
  assert.equal(afterInvalid.rows[0].count, beforeInvalid.rows[0].count);
  console.log(
    'Manual files: five blank formats, edit/save/readback/export/reopen and invalid-create rollback passed'
  );
  const recentResponse = await app.inject({
    method: 'GET',
    url: '/api/v1/files/recent?limit=20',
    headers: { cookie }
  });
  assert.equal(recentResponse.statusCode, 200, recentResponse.body);
  const recentBefore = recentResponse.json().data;
  // The loop above creates more than twenty files; the oldest (docx) may fall
  // outside the first page, so the page must be ordered newest-first and carry
  // the newest manual file with its saved version bound.
  assert.equal(recentBefore.length, 20);
  for (let index = 1; index < recentBefore.length; index++)
    assert(
      recentBefore[index - 1].updatedAt >= recentBefore[index].updatedAt,
      'recent files must be ordered newest first'
    );
  // The export→open round trip also materializes a fresh v1 document under the
  // same name; the saved original is the version-2 entry.
  const newestManual = recentBefore.find(
    (entry) => entry.kind === 'document' && entry.name === 'manual-blank.txt' && entry.version === 2
  );
  assert(newestManual, JSON.stringify(recentBefore));
  await app.inject({
    method: 'POST',
    url: '/api/v1/files/operations',
    headers: { cookie },
    payload: { action: 'delete', source: { kind: 'document', id: newestManual.id } }
  });
  const recentAfter = (
    await app.inject({ method: 'GET', url: '/api/v1/files/recent?limit=20', headers: { cookie } })
  ).json().data;
  assert(
    !recentAfter.some((entry) => entry.id === newestManual.id),
    'recycled files must leave the recent list'
  );
  console.log('Recent files: newest-first page, version binding and recycle exclusion passed');
  const pdfImported = await importFile('manual-upload.pdf', pdfFixture());
  assert.equal(pdfImported.format, 'pdf');
  assert.equal((await office('inspect', { documentId: pdfImported.id })).format, 'pdf');
  await importFile('false-extension.docx', Buffer.from('plain text'), {}, 400);
  console.log(
    'Human imports: five editable formats and PDF, true format validation, explicit same-name decisions and durable replay passed'
  );
  for (const format of ['docx', 'xlsx', 'pptx']) {
    const created = await office('create', { format, title: `workbench-${format}` });
    assert(isEntityId(created.documentId), 'New documents must use backend UUIDv7');
    const initial = inspect(await office('inspect', { documentId: created.documentId }));
    const commands =
      format === 'docx'
        ? [
            {
              type: 'setTextBody',
              blockId: initial.blocks[0].blockId,
              text: 'Word saved through Document authority'
            }
          ]
        : format === 'xlsx'
          ? [
              {
                type: 'setTableCell',
                sheetId: initial.sheets[0].sheetId,
                cell: 'A1',
                value: 'Excel saved through Document authority'
              }
            ]
          : [
              {
                type: 'setNotes',
                slideId: initial.slides[0].slideId,
                text: 'PowerPoint saved through Document authority'
              }
            ];
    const saved = await office('transact', {
      documentId: created.documentId,
      baseVersion: created.version,
      baseDigest: created.digest,
      commands
    });
    assert.equal(saved.version, created.version + 1);
    assert(isEntityId(created.operationId));
    assert(isEntityId(saved.operationId));
    const saveRequestKey = `office-acceptance-${request}`;
    const recoveredReceipt = await office('getoperation', {
      documentId: saved.documentId,
      requestKey: saveRequestKey
    });
    assert.equal(recoveredReceipt.operationId, saved.operationId);
    assert.equal(recoveredReceipt.version, saved.version);
    assert.notEqual(saved.digest, created.digest);
    const reopened = await office('inspect', { documentId: created.documentId });
    assert.equal(reopened.digest, saved.digest);
    assert.match(JSON.stringify(inspect(reopened)), /saved through Document authority/);
    const draftCommands = commands.map((command) => ({
      ...command,
      ...(format === 'xlsx' ? { value: 'Draft snapshot only' } : { text: 'Draft snapshot only' })
    }));
    const snapshot = await office('snapshot', {
      documentId: saved.documentId,
      baseVersion: saved.version,
      baseDigest: saved.digest,
      draftSequence: 1,
      commands: draftCommands
    });
    assert(isEntityId(snapshot.snapshotId));
    assert.equal(snapshot.snapshot, true);
    assert.equal(snapshot.savedDigest, saved.digest);
    assert.equal(snapshot.version, saved.version);
    const selection = {
      documentId: saved.documentId,
      version: saved.version,
      digest: snapshot.digest,
      format,
      name: `source.${format}`,
      label: '草稿引用',
      ...(format === 'docx'
        ? { blockId: commands[0].blockId }
        : format === 'xlsx'
          ? { sheetId: commands[0].sheetId, cell: commands[0].cell }
          : { slideId: commands[0].slideId, elementId: commands[0].elementId })
    };
    const draftReference = {
      selection,
      annotations: [],
      intent: 'analysis',
      snapshotId: snapshot.snapshotId,
      savedDigest: saved.digest,
      draftSequence: 1
    };
    const citedDraft = await office('readreference', {
      documentId: saved.documentId,
      reference: draftReference
    });
    assert.equal(citedDraft.result.referenceKind, 'draft');
    assert.equal(citedDraft.digest, snapshot.digest);
    assert.match(JSON.stringify(inspect(citedDraft)), /Draft snapshot only/);
    const citedSaved = await office('readreference', {
      documentId: saved.documentId,
      reference: {
        selection: { ...selection, digest: saved.digest },
        annotations: [],
        intent: 'analysis'
      }
    });
    assert.equal(citedSaved.result.referenceKind, 'saved');
    assert.match(JSON.stringify(inspect(citedSaved)), /saved through Document authority/);
    const draftRead = await office('inspect', {
      documentId: saved.documentId,
      snapshotId: snapshot.snapshotId
    });
    assert.equal(draftRead.digest, snapshot.digest);
    assert.match(JSON.stringify(inspect(draftRead)), /Draft snapshot only/);
    const unchanged = await office('inspect', { documentId: saved.documentId });
    assert.equal(unchanged.version, saved.version);
    assert.equal(unchanged.digest, saved.digest);
    const draftRows = await pool.query(
      `SELECT content FROM document_draft_snapshots
      WHERE tenant_id=$1 AND owner_user_id=$2 AND document_id=$3 AND snapshot_id=$4`,
      [actor.tenantId, actor.userId, saved.documentId, snapshot.snapshotId]
    );
    const draftBytes = draftRows.rows[0]?.content;
    assert(Buffer.isBuffer(draftBytes));
    assert.equal(draftBytes.subarray(0, 2).toString(), 'PK');
    await recordFile(`draft.${format}`, draftBytes, {
      documentId: saved.documentId,
      version: saved.version,
      snapshotId: snapshot.snapshotId,
      savedDigest: saved.digest,
      immutableDraftVerified: true,
      roundTripVerified: false
    });
    const exported = await office('export', {
      documentId: saved.documentId,
      targetVersion: saved.version
    });
    const bytes = await download(exported.attachmentId);
    assert.equal(bytes.subarray(0, 2).toString(), 'PK');
    const reimported = await office('open', { attachmentId: exported.attachmentId });
    assert.equal(reimported.digest, saved.digest);
    assert.match(JSON.stringify(inspect(reimported)), /saved through Document authority/);
    assert(isEntityId(reimported.documentId));
    const repeatedOpen = await office('open', { attachmentId: exported.attachmentId });
    assert.equal(repeatedOpen.documentId, reimported.documentId);
    await recordFile(`sample.${format}`, bytes, {
      documentId: saved.documentId,
      version: saved.version,
      roundTripVerified: true
    });
    const originalOperation = await office('getoperation', {
      documentId: saved.documentId,
      operationId: saved.operationId
    });
    assert.equal(originalOperation.result.operation.resultDigest, saved.digest);
    const undone = await office('undo', {
      documentId: saved.documentId,
      baseVersion: saved.version,
      baseDigest: saved.digest,
      operationId: saved.operationId
    });
    assert.equal(undone.version, saved.version + 1);
    assert.equal(undone.digest, created.digest);
    assert(isEntityId(undone.operationId));
    const reopenedInverse = await office('inspect', { documentId: saved.documentId });
    assert.equal(reopenedInverse.operationId, undone.operationId);
    assert.equal(reopenedInverse.operation.reversionDepth, 1);
    const redone = await office('undo', {
      documentId: saved.documentId,
      baseVersion: undone.version,
      baseDigest: undone.digest,
      operationId: undone.operationId
    });
    assert.equal(redone.version, saved.version + 2);
    assert.equal(redone.digest, saved.digest);
    assert.equal(redone.operation.reversionDepth, 2);
    const ledger = await office('listoperations', { documentId: saved.documentId });
    assert.equal(ledger.result.operations.length, 4);
    assert.equal(
      ledger.result.operations.find((row) => row.id === saved.operationId).revertedByOperationId,
      undone.operationId
    );
    const operationCount = await pool.query(
      'SELECT count(*) FROM document_operations WHERE document_id=$1',
      [saved.documentId]
    );
    assert.equal(Number(operationCount.rows[0].count), 4);
    const groupCommands =
      format === 'docx'
        ? [
            { ...commands[0], text: 'Grouped native text' },
            { type: 'setParagraphStyle', blockId: commands[0].blockId, italic: true }
          ]
        : format === 'xlsx'
          ? [{ ...commands[0], value: 'Grouped native cell' }]
          : [{ ...commands[0], text: 'Grouped native notes' }];
    const grouped = await office('transact', {
      documentId: saved.documentId,
      baseVersion: redone.version,
      baseDigest: redone.digest,
      commands: groupCommands
    });
    const laterCommands =
      format === 'docx'
        ? [{ type: 'setPageLayout', pageLayout: { orientation: 'landscape' } }]
        : format === 'xlsx'
          ? [
              {
                type: 'setTableCell',
                sheetId: commands[0].sheetId,
                cell: 'B1',
                value: 'Later independent cell'
              }
            ]
          : [
              {
                type: 'setTextBody',
                elementId: initial.slides[0].elements.find((element) => element.text).elementId,
                paragraphs: [{ runs: [{ text: 'Later independent page text' }] }]
              }
            ];
    const later = await office('transact', {
      documentId: saved.documentId,
      baseVersion: grouped.version,
      baseDigest: grouped.digest,
      commands: laterCommands
    });
    const localInverse = await office('undo', {
      documentId: saved.documentId,
      baseVersion: later.version,
      baseDigest: later.digest,
      operationId: grouped.operationId
    });
    assert.equal(localInverse.version, later.version + 1);
    assert(!JSON.stringify(inspect(localInverse)).includes('Grouped native'));
    if (format !== 'docx') assert.match(JSON.stringify(inspect(localInverse)), /Later independent/);
    if (format === 'docx') assert.equal(inspect(localInverse).pageLayout.orientation, 'landscape');
    const inverseExport = await office('export', {
      documentId: saved.documentId,
      targetVersion: localInverse.version
    });
    const inverseBytes = await download(inverseExport.attachmentId);
    const inverseImport = await office('open', { attachmentId: inverseExport.attachmentId });
    assert.equal(inverseImport.digest, localInverse.digest);
    assert(!JSON.stringify(inspect(inverseImport)).includes('Grouped native'));
    await recordFile(`native-inverse.${format}`, inverseBytes, {
      documentId: saved.documentId,
      version: localInverse.version,
      independentLaterChangesRetained: true,
      roundTripVerified: true
    });
    const localRedo = await office('undo', {
      documentId: saved.documentId,
      baseVersion: localInverse.version,
      baseDigest: localInverse.digest,
      operationId: localInverse.operationId
    });
    assert.equal(localRedo.digest, later.digest);
    const currentLedger = await office('listoperations', { documentId: saved.documentId });
    assert.equal(currentLedger.result.operations.length, 8);
    documents[format] = {
      documentId: saved.documentId,
      version: saved.version,
      digest: saved.digest
    };
    console.log(
      `Office acceptance: ${format} create, save, reopen, export/reimport, durable undo/redo, independent native inverse and read-only receipt passed`
    );
  }
  const meta = new PgArtifactMetaStore(pool);
  const attachments = new DocumentHostAttachments(
    new ArtifactService(meta, new FsBlobStore(directory)),
    meta
  );
  const pdfBytes = pdfFixture();
  const pdfId = newEntityId();
  await attachments.publish(actor, {
    id: pdfId,
    name: 'workbench.pdf',
    mediaType: 'application/pdf',
    content: pdfBytes
  });
  const pdf = await office('open', { attachmentId: pdfId });
  assert.equal(inspect(pdf).editable, false);
  assert.equal(inspect(pdf).pageCount, 2);
  const rendered = await office('render', { documentId: pdf.documentId });
  const preview = rendered.result.preview;
  const renderedBytes = await download(preview.attachmentId);
  assert.deepEqual(renderedBytes, pdfBytes);
  assert.equal(createHash('sha256').update(renderedBytes).digest('hex'), preview.digest);
  await recordFile('sample.pdf', renderedBytes, {
    documentId: pdf.documentId,
    version: pdf.version,
    originalBytesVerified: true,
    pageCount: 2
  });
  const mutation = await app.inject({
    method: 'POST',
    url: '/api/self/v1/plugins/deployment%3Akeeco.office.office/tools/transact',
    headers: { cookie, 'idempotency-key': 'pdf-mutation-refused' },
    payload: {
      input: {
        documentId: pdf.documentId,
        commands: [{ type: 'rotatePage', page: 1, rotation: 90 }]
      }
    }
  });
  assert(mutation.statusCode >= 400 && mutation.statusCode < 500, mutation.body);
  assert.equal((await office('inspect', { documentId: pdf.documentId })).digest, pdf.digest);
  documents.pdf = { documentId: pdf.documentId, attachmentId: pdfId, digest: pdf.digest };
  const htmlId = newEntityId();
  await attachments.publish(actor, {
    id: htmlId,
    name: 'workbench.html',
    mediaType: 'text/html',
    content: Buffer.from(
      '<!doctype html><html><body><h1>File authority HTML</h1><button onclick="this.textContent=\'Rendered\'">Run</button></body></html>'
    )
  });
  const html = await office('open', { attachmentId: htmlId });
  const original = inspect(html).text;
  const replacement = original.replace('File authority HTML', 'Saved HTML');
  const savedHtml = await office('transact', {
    documentId: html.documentId,
    baseVersion: html.version,
    baseDigest: html.digest,
    commands: [
      {
        type: 'patchSourceRange',
        startCharacter: 0,
        endCharacter: original.length,
        expectedText: original,
        replacement
      }
    ]
  });
  assert.equal(inspect(await office('inspect', { documentId: html.documentId })).text, replacement);
  documents.html = { documentId: html.documentId, attachmentId: htmlId, digest: savedHtml.digest };
  const catalog = await new PgFileCatalog(pool).list(actor, { query: '', type: 'all', offset: 0 });
  for (const { documentId } of Object.values(documents))
    assert(
      catalog.data.some((entry) => entry.kind === 'document' && entry.id === documentId),
      JSON.stringify(catalog)
    );
  console.log(
    'Office acceptance: PDF real bytes/read-only rejection, HTML source save and shared file catalog passed'
  );
  console.log(JSON.stringify({ officeDocuments: documents }));
  if (evidenceDirectory)
    await writeFile(
      resolve(evidenceDirectory, 'manifest.json'),
      JSON.stringify({ synthetic: true, realModel: false, fileEvidence }, null, 2) + '\n'
    );
  return documents;
}
