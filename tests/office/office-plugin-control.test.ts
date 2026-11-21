import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { Context, Service, type Context as CordisContext, type Plugin } from '@keeco/cordis';
import { InMemoryDocumentStore } from '@keeco/document';
import { newEntityId } from '@keeco/ids';
import { SqliteDatabase } from '@keeco/storage';
import { openComposition, runtimeManagementEntries } from '@keeco/plugins/composition';
import { createDocumentOfficePlugin } from '@keeco/plugins/documents';
import {
  firstPartyOfficeAuthorizer,
  memoryOfficeTemplateCatalog,
  officeManagement,
  officeProjection
} from '@keeco/plugins/documents';
import { openRuntimePluginControls } from '../../apps/api/src/runtime-plugin-management.js';

class DocumentProbe extends Service {
  readonly store = new InMemoryDocumentStore();
  released = false;
  constructor(ctx: CordisContext) {
    super(ctx, 'document');
  }
}

const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

it('hides the office surface when disabled and keeps the template row for the next start', async () => {
  const root = await mkdtemp(join(tmpdir(), 'keeco-office-control-'));
  roots.push(root);
  const db = await SqliteDatabase.open(join(root, 'control.sqlite'));
  await db.query('CREATE TABLE host_owners (owner_id TEXT PRIMARY KEY)');
  const controls = await openRuntimePluginControls({ sqlite: db }, 'office-host');
  const context = new Context();
  const composition = openComposition(context, [
    { id: 'document', name: '@keeco/document' },
    { id: 'keeco-office', name: '@keeco/plugins/documents' }
  ]);
  const catalog = memoryOfficeTemplateCatalog();
  const person = { tenantId: newEntityId(), userId: newEntityId() };
  await catalog.save({
    actor: person,
    key: 'weekly.report',
    name: '周报',
    format: 'pptx',
    kind: 'template',
    bytes: new Uint8Array([1, 2, 3]),
    manifestStatus: 'confirmed',
    createdBy: person.userId
  });
  const documentPlugin: Plugin.Object = {
    name: 'document-probe',
    provide: 'document',
    apply(ctx) {
      new DocumentProbe(ctx);
    }
  };
  try {
    await composition.mount({ name: '@keeco/document', plugin: documentPlugin });
    await composition.mount(
      controls.registration('keeco.office', {
        id: 'keeco-office',
        name: '@keeco/plugins/documents',
        projection: { ...officeProjection, management: officeManagement },
        plugin: createDocumentOfficePlugin({
          templates: catalog,
          installationAuthorizer: firstPartyOfficeAuthorizer({ installations: ['local'] }),
          attachments: {
            async read() {
              throw new Error('unused');
            },
            async publish() {
              throw new Error('unused');
            }
          }
        })
      })
    );
    const officeRow = () => composition.snapshot().find((row) => row.id === 'keeco-office');
    expect(officeRow()?.runtime?.ui?.active).toBe(true);
    expect(runtimeManagementEntries(composition.snapshot()).map((entry) => entry.name)).toContain(
      '办公'
    );
    const names = async (key: string) => {
      const listed = (await context.office.invoke(
        person,
        'listtemplates',
        JSON.stringify({ kind: 'template' }),
        key
      )) as { templates: Array<{ key: string; name: string }> };
      return listed.templates
        .filter((item) => item.key === 'weekly.report')
        .map((item) => item.name);
    };
    expect(await names('list-1')).toEqual(['周报']);
    await db.query('INSERT INTO host_owners(owner_id) VALUES (?)', [person.userId]);
    expect((await controls.change('keeco.office', 0, false, 'stop', person.userId)).status).toBe(
      'disabled'
    );
    expect(officeRow()?.runtime?.ui).toEqual({ active: false, generation: null });
    expect(officeRow()?.runtime?.management?.name).toBe('办公');
    expect(
      (await catalog.list(person, { kind: 'template' })).some(
        (item) => item.key === 'weekly.report'
      )
    ).toBe(true);
    let refused = false;
    try {
      const host = context.office;
      if (!host.available || host.released) refused = true;
      else await host.invoke(person, 'listtemplates', '{}', 'list-2');
    } catch {
      refused = true;
    }
    expect(refused).toBe(true);
    expect((await controls.change('keeco.office', 1, true, 'start', person.userId)).status).toBe(
      'enabled'
    );
    expect(officeRow()?.runtime?.ui?.active).toBe(true);
    expect(await names('list-3')).toEqual(['周报']);
  } finally {
    await composition.dispose();
    await db.close();
  }
});
