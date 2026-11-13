import '../../packages/plugins/src/builtin/office/service/src/node-platform.js';
import { readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { newEntityId } from '@keeco/ids';
import { InMemoryDocumentStore } from '@keeco/document';
import { SqliteDatabase } from '@keeco/storage';
import { ComputeHost, OfficeService } from '@keeco/office';
import {
  memoryOfficeTemplateCatalog,
  sqliteOfficeTemplateCatalog,
  sqliteTemplateBlobs
} from '../../packages/plugins/src/builtin/office/template-catalog.js';

it('protects explicit Word template structure atomically while allowing text edits and human restructuring', async () => {
  const actor = { tenantId: newEntityId(), userId: newEntityId() };
  const catalog = memoryOfficeTemplateCatalog();
  const saved = await catalog.save({
    actor,
    key: 'minutes',
    name: '会议纪要',
    format: 'docx',
    kind: 'template',
    bytes: readFileSync(
      new URL(
        '../../packages/plugins/src/builtin/office/kernel/templates/project-minutes.docx',
        import.meta.url
      )
    ),
    manifestStatus: 'confirmed'
  });
  const store = new InMemoryDocumentStore();
  const compute = new ComputeHost();
  const reviewed: unknown[] = [];
  const service = new OfficeService({
    store,
    templates: catalog,
    compute: (job, signal) => compute.run(job, signal),
    installationAuthorizer: { authorize: async () => true },
    attachments: {
      read: async () => {
        throw new Error('unexpected read');
      },
      publish: async () => ({ id: newEntityId(), name: 'reviewed.docx' })
    },
    reviewPublication: async (_ctx, document) => {
      reviewed.push(document.templateFields);
    }
  });
  const invoke = (
    source: 'human' | 'model',
    operation: string,
    args: unknown,
    key = newEntityId()
  ) =>
    service.invokeWithContext(
      { actor, source, installationId: 'test', callId: key, turnId: 'writing' },
      operation,
      JSON.stringify(args),
      key
    );
  try {
    const created = (await invoke('model', 'create', {
      format: 'docx',
      title: '验收会议纪要',
      template: { templateId: saved.templateId }
    })) as { documentId: string; version: number; digest: string };
    const contract = (await catalog.readUse(actor, created.documentId))!.editingContract!;
    expect(contract.preserveStructure).toBe(true);
    expect(contract.fields.length).toBeGreaterThan(0);
    const field =
      contract.fields.find((item) => item.labels.some((label) => label.includes('会议'))) ??
      contract.fields[0]!;
    const edit = (await invoke('model', 'transact', {
      documentId: created.documentId,
      baseVersion: created.version,
      baseDigest: created.digest,
      commands: [
        {
          type: 'setTextBody',
          blockId: field.blockId,
          text: '11月13日：完成12项，剩余8项待确认负责人。'
        }
      ]
    })) as { version: number; digest: string };
    expect(edit.version).toBe(2);
    const before = await store.readDocument(actor, created.documentId, 0);
    await expect(
      invoke('model', 'transact', {
        documentId: created.documentId,
        baseVersion: edit.version,
        baseDigest: edit.digest,
        commands: [
          { type: 'setTextBody', blockId: field.blockId, text: '不应留下的部分修改' },
          { type: 'insertParagraph', text: '多出来的一段' }
        ]
      })
    ).rejects.toThrow('保留模板结构');
    expect(await store.readDocument(actor, created.documentId, 0)).toMatchObject({
      version: before.version,
      digest: before.digest,
      content: before.content
    });
    await expect(
      invoke('model', 'compose', {
        documentId: created.documentId,
        baseVersion: edit.version,
        baseDigest: edit.digest,
        plan: {
          kind: 'docx',
          replaceExisting: true,
          title: '重建',
          blocks: [{ type: 'paragraph', text: '丢弃原表格' }]
        }
      })
    ).rejects.toThrow('保留模板结构');
    expect((await store.readDocument(actor, created.documentId, 0)).version).toBe(2);
    await invoke('model', 'export', { documentId: created.documentId });
    expect(reviewed[0]).toEqual(contract.fields);
    await invoke('human', 'transact', {
      documentId: created.documentId,
      baseVersion: edit.version,
      baseDigest: edit.digest,
      commands: [{ type: 'insertParagraph', text: '用户明确添加的段落' }]
    });
    await invoke('model', 'export', { documentId: created.documentId });
    expect(reviewed[1]).toBeUndefined();
    const flexible = (await invoke('model', 'create', {
      format: 'docx',
      title: '改编',
      template: { templateId: saved.templateId, preserveStructure: false },
      plan: {
        kind: 'docx',
        title: '改编',
        blocks: [{ type: 'paragraph', text: '用户要求重组正文' }]
      }
    })) as { documentId: string };
    expect((await catalog.readUse(actor, flexible.documentId))?.editingContract).toBeUndefined();
  } finally {
    await compute.dispose();
  }
}, 60_000);

it('retains the editing contract across SQLite reopen without requiring access to revoked template bytes', async () => {
  const root = await mkdtemp(join(tmpdir(), 'office-contract-'));
  const path = join(root, 'data.sqlite');
  const actor = { tenantId: newEntityId(), userId: newEntityId() };
  let db = await SqliteDatabase.open(path);
  try {
    let catalog = await sqliteOfficeTemplateCatalog(db, sqliteTemplateBlobs(db));
    const saved = await catalog.save({
      actor,
      key: 'contract',
      name: '合同',
      format: 'docx',
      kind: 'template',
      bytes: new Uint8Array([1, 2, 3]),
      manifestStatus: 'confirmed'
    });
    const source = (await catalog.resolve(actor, { templateId: saved.templateId })).source;
    const editingContract = {
      preserveStructure: true as const,
      structureFingerprint: 'shape-digest',
      fields: [{ blockId: 'p2', labels: ['[作者]'] }]
    };
    const documentId = newEntityId();
    await catalog.recordUse(actor, documentId, { ...source, editingContract });
    await catalog.revoke(actor, saved.revisionId);
    await db.close();
    db = await SqliteDatabase.open(path);
    catalog = await sqliteOfficeTemplateCatalog(db, sqliteTemplateBlobs(db));
    expect((await catalog.readUse(actor, documentId))?.editingContract).toEqual(editingContract);
    expect(await catalog.readUse({ ...actor, userId: newEntityId() }, documentId)).toBeNull();
    await expect(catalog.resolve(actor, { templateId: saved.templateId })).rejects.toThrow();
  } finally {
    await db.close();
    await rm(root, { recursive: true, force: true });
  }
});
