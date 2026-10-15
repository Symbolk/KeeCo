const root = '/Users/zhpeng/workspace/projects/code/company/KeeCo/.worktree/doc-office-dev';
const { OfficeService, ComputeHost } = await import(`${root}/packages/office/dist/index.js`);
const { InMemoryDocumentStore } = await import(`${root}/packages/document/dist/memory.js`);
const { pptxEngine } = await import(`${root}/packages/office/dist/formats.js`);
const { openDocument, parseZip, replaceZipParts, writeZip, readPartBytes } = await import(`${root}/packages/office-kernel/dist/index.js`);
const { createNodeHost } = await import(`${root}/packages/office-kernel/dist/node-host.js`);
const actor = { tenantId: 'audit-memory', userId: 'audit-memory' };
const store = new InMemoryDocumentStore();
const host = new ComputeHost();
const files = new Map();
let exportCount = 0;
let controller;
const service = new OfficeService({
  store,
  compute: async (job, signal) => {
    if (controller && job.operation === 'export' && ++exportCount === 2) controller.abort();
    return host.run(job, signal);
  },
  attachments: {
    read: async (_actor, id) => files.get(id),
    publish: async (_actor, id, name, content) => { files.set(id, { name, content }); return { id, name }; }
  },
  installationAuthorizer: { authorize: async () => true }
});
try {
  const created = await service.invoke(actor, 'create', JSON.stringify({ format: 'xlsx', title: 'audit memory' }), 'create-sheet');
  const view = await service.invoke(actor, 'inspect', JSON.stringify({ documentId: created.documentId }), '');
  const sheetId = view.metadata.sheets[0].sheetId;
  const edit = (value) => ({ documentId: created.documentId, commands: [{ type: 'setTableCell', sheetId, cell: 'A1', number: value }] });
  const saved = await service.invoke(actor, 'transact', JSON.stringify({ ...edit(245), baseVersion: created.version, baseDigest: created.digest }), 'human');
  try {
    const result = await service.invoke(actor, 'transact', JSON.stringify(edit(260)), 'without-baseline');
    console.log('BASELINE_OMITTED', JSON.stringify({ accepted: true, previousVersion: saved.version, newVersion: result.version }));
  } catch (error) {
    console.log('BASELINE_OMITTED', JSON.stringify({ accepted: false, code: error.code }));
  }
  const decks = [];
  for (let index = 0; index < 2; index++) decks.push(await service.invoke(actor, 'create', JSON.stringify({ format: 'pptx', title: 'memory ' + index }), 'deck-' + index));
  controller = new AbortController();
  try {
    await service.invokeWithContext({ actor, installationId: 'local', callId: 'audit-batch', source: 'human', signal: controller.signal }, 'exportbatch', JSON.stringify({ items: decks.map((deck) => ({ documentId: deck.documentId })) }), 'batch');
  } catch (error) {
    console.log('BATCH_CANCEL', JSON.stringify({ publishedCount: files.size, code: error.code, message: error.message, details: error.details }));
  }
  const deck = pptxEngine.create('hidden check', 'business').document;
  const parsed = parseZip(deck);
  const entry = parsed.entries.find((entry) => /^ppt\/slides\/slide\d+\.xml$/.test(entry.name));
  const xml = new TextDecoder().decode(readPartBytes(entry, createNodeHost()));
  const changed = xml.replace(/<p:sld(?=[\s>])/, '<p:sld show="0"');
  if (changed === xml) throw Error('fixture injection failed');
  const bytes = writeZip(replaceZipParts(parsed, { [entry.name]: new TextEncoder().encode(changed) }).zip);
  const model = openDocument(bytes, createNodeHost()).model;
  const pdf = await pptxEngine.renderPdf(bytes);
  console.log('HIDDEN_SLIDE', JSON.stringify({ sourceShow: '0', parsedHidden: model.slides[0].hidden, pdfPages: pdf.metadata.pdf.pageCount, reportedHidden: pdf.metadata.pdf.hiddenSlides }));
} finally {
  await service.close();
  await host.dispose();
}
