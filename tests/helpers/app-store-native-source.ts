import { testHost } from './app-store-preparation.js';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';
import { expect, it, vi } from 'vitest';
import { newEntityId } from '@keeco/ids';
import type { AppStoreOwner } from '@keeco/contracts';
import {
  AppStoreManagementService,
  appStoreDigest,
  descriptionDigest,
  publicationBinding,
  type AppStoreCatalog,
  type AppStoreInstallations
} from '../../packages/app-store/dist/index.js';
import {
  previouslyPublishedTodoSharing,
  todoApplicationDescriptions
} from '../../packages/plugins/dist/composition/app-store-todos-history.js';
import { NativeAppStoreSource } from '../../packages/plugins/dist/composition/app-store-native.js';
import {
  AppStoreBuiltinHost,
  findNativeTodosApplication,
  projectsHostDefinition
} from '../../packages/plugins/dist/composition/app-store-agenda-host.js';
import {
  nativeAppStoreDescriptions,
  nativeAppStoreDescriptionHistory
} from '../../packages/plugins/dist/composition/app-store-native-definitions.js';

/** A qualified TypeScript symbol points to the implementation, even when
 * its file never calls the method using the class-qualified spelling. */
async function assertImplementationSymbol(path: string, symbol: string) {
  const code = await readFile(path, 'utf8');
  if (!symbol.includes('.') || !path.endsWith('.ts')) {
    expect(code, path).toContain(symbol);
    return;
  }
  const source = ts.createSourceFile(path, code, ts.ScriptTarget.Latest);
  const found = source.statements.some(
    (declaration) =>
      ts.isClassDeclaration(declaration) &&
      declaration.members.some(
        (member) =>
          ts.isMethodDeclaration(member) &&
          member.body &&
          ts
            .getModifiers(member)
            ?.some((modifier) => modifier.kind === ts.SyntaxKind.StaticKeyword) &&
          declaration.name?.text + '.' + member.name.getText(source) === symbol
      )
  );
  expect(found, path + ' must declare ' + symbol).toBe(true);
}

export interface NativeFixture {
  catalog: AppStoreCatalog;
  peer: AppStoreCatalog;
  installations: AppStoreInstallations;
  sql(sql: string): Promise<unknown>;
  /** Deliberate corruption of this fixture's disposable store only. */
  allowCorruption(): Promise<unknown>;
  close(): Promise<void>;
}
export function nativeSourceContract(open: () => Promise<NativeFixture>) {
  async function world(
    run: (f: NativeFixture, owner: AppStoreOwner, source: NativeAppStoreSource) => Promise<void>
  ) {
    const f = await open();
    try {
      await run(f, { kind: 'account', id: newEntityId() }, new NativeAppStoreSource(f.catalog));
    } finally {
      await f.close();
    }
  }
  it.each([
    ['original', 'sha256:3a9d1912a97cd6ba36cdbb09aa9410464175313c77daddd05fe114dbec7ef200'],
    ['dev', 'sha256:7c1f79a27ada536c1b52fe741089964e2ba39cc0d3488c7dba58a8ff73cbfce2']
  ])('publishes todo sharing from the exact %s November 8 receipt', (edition, digest) =>
    world(async (f, owner, source) => {
      const original = todoApplicationDescriptions().find(
        (row) => row.revision === '2026.11.08.1'
      )!;
      const previous = edition === 'original' ? original : previouslyPublishedTodoSharing();
      expect(descriptionDigest(previous.artifact)).toBe(digest);
      const { item, version } = await f.catalog.reserveSource(owner, previous);
      const binding = await publicationBinding(f.catalog, owner, item.id, version.id);
      const evidence = await source.verify(binding);
      expect(evidence).not.toBeNull();
      await f.catalog.publishAdmitted(owner, item.id, version.id, 0, {
        id: newEntityId(),
        acceptedAt: new Date().toISOString(),
        evidence: evidence!
      });
      expect((await findNativeTodosApplication(f.catalog, owner))?.source?.versionId).toBe(
        version.id
      );
      const current = await source.initializeKey(owner, 'todos');
      expect(current.item.id).toBe(item.id);
      expect(current.version.id).not.toBe(version.id);
      const mapped = await f.catalog.getSource(owner, item.id, current.version.id);
      expect(mapped?.predecessor).toBe(previous.revision);
      expect(mapped?.revision).toBe('2026.11.11.1');
      expect(mapped?.version.artifactDigest).toBe(
        'sha256:aba0106eaa7c87232e190ecdeab4685f88c5338daa2fcdd2bdfc16e748a31ed0'
      );
      expect(JSON.parse(mapped!.artifact).webHostABI.operations).toContain('share');
      expect(await source.verifyInstalled(binding)).not.toBeNull();
      expect((await source.initializeKey(owner, 'todos')).version.id).toBe(current.version.id);
      const altered = previous.artifact + ' ';
      await expect(
        f.catalog.reserveSource(owner, {
          ...previous,
          artifact: altered,
          version: { ...previous.version, artifactDigest: descriptionDigest(altered) }
        })
      ).rejects.toMatchObject({ code: 'app_store_source_drift' });
    })
  );
  it('verifies a host version from one fresh atomic source snapshot without retaining a decision', () =>
    world(async (f, owner, source) => {
      const definition = nativeAppStoreDescriptions().find(
        (entry) => entry.sourceKey === 'projects'
      )!;
      const { item, version } = await f.catalog.reserveSource(owner, definition);
      const reads = [
        vi.spyOn(f.catalog, 'getSource'),
        vi.spyOn(f.catalog, 'getItem'),
        vi.spyOn(f.catalog, 'getVersion')
      ];
      const atomic = vi.spyOn(f.catalog, 'getSourceVersion');
      try {
        expect(await source.verifyHostVersion(owner, item.id, version.id)).toEqual(version);
        for (const read of reads) expect(read).not.toHaveBeenCalled();
        expect(atomic).toHaveBeenCalledTimes(1);
        await f.sql(
          `UPDATE store_versions SET revoked_at='2026-11-02T00:00:00Z' WHERE id='${version.id}'`
        );
        await expect(
          source.verifyHostVersion(owner, item.id, version.id, true)
        ).rejects.toMatchObject({ code: 'app_store_version_revoked' });
        for (const read of reads) expect(read).not.toHaveBeenCalled();
        expect(atomic).toHaveBeenCalledTimes(2);
      } finally {
        for (const read of reads) read.mockRestore();
        atomic.mockRestore();
      }
    }));
  it('reads exact source ownership and visible item/version facts in one catalog snapshot', () =>
    world(async (f, owner) => {
      const definition = nativeAppStoreDescriptions().find(
        (entry) => entry.sourceKey === 'projects'
      )!;
      const { item, version } = await f.catalog.reserveSource(owner, definition);
      const expected = async () => ({
        source: await f.catalog.getSource(owner, item.id, version.id),
        item: await f.catalog.getItem(owner, item.id),
        version: await f.catalog.getVersion(owner, item.id, version.id)
      });
      expect(await f.catalog.getSourceVersion(owner, item.id, version.id)).toEqual(
        await expected()
      );
      expect(
        await f.catalog.getSourceVersion({ ...owner, id: newEntityId() }, item.id, version.id)
      ).toBeNull();
      expect(await f.catalog.getSourceVersion(owner, newEntityId(), version.id)).toBeNull();
      expect(await f.catalog.getSourceVersion(owner, item.id, newEntityId())).toBeNull();
      await f.sql(
        `UPDATE store_versions SET revoked_at='2026-11-02T00:00:00Z' WHERE id='${version.id}'`
      );
      expect(await f.catalog.getSourceVersion(owner, item.id, version.id)).toEqual(
        await expected()
      );
      await f.sql(`UPDATE store_items SET owner_id='${newEntityId()}' WHERE id='${item.id}'`);
      expect(await f.catalog.getSourceVersion(owner, item.id, version.id)).toEqual(
        await expected()
      );
      expect(await f.catalog.getSourceVersion(owner, item.id, version.id)).toMatchObject({
        item: null,
        version: null
      });
    }));
  it.each(['owner', 'public'] as const)(
    'preserves %s source intent through public historical visibility changes',
    (visibility) =>
      world(async (f, owner) => {
        // These isolated row changes exercise visibility predicates, not publication acceptance.
        const artifact = 'visibility contract';
        const { item, version } = await f.catalog.reserveSource(owner, {
          schemaVersion: 2,
          sourceClass: 'developer-tool',
          sourceIdentity: 'isolated.visibility',
          sourceKey: 'retained',
          revision: '1',
          predecessor: null,
          publicationHead: { versionId: null, revision: 0 },
          item: {
            kind: 'skill',
            name: 'Retained',
            summary: '',
            publisherName: 'fixture',
            visibility
          },
          version: {
            label: '1',
            artifactDigest: descriptionDigest(artifact),
            manifest: {
              schemaVersion: 1,
              hosts: ['desktop'],
              capabilities: [],
              permissions: []
            }
          },
          artifact
        });
        const next = await f.catalog.appendVersion(owner, item.id, {
          label: '2',
          artifactDigest: descriptionDigest('next'),
          manifest: version.manifest
        });
        await f.sql(
          `UPDATE store_versions SET published_at='2026-11-02T00:00:00Z' WHERE item_id='${item.id}'`
        );
        await f.sql(
          `UPDATE store_item_heads SET version_id='${next.id}',revision=1 WHERE item_id='${item.id}'`
        );
        await f.sql(
          `UPDATE store_items SET owner_id='${newEntityId()}',visibility='public' WHERE id='${item.id}'`
        );
        const sameAsOriginal = async () => {
          const expected = {
            source: await f.catalog.getSource(owner, item.id, version.id),
            item: await f.catalog.getItem(owner, item.id),
            version: await f.catalog.getVersion(owner, item.id, version.id)
          };
          const actual = await f.catalog.getSourceVersion(owner, item.id, version.id);
          expect(actual).toEqual(expected);
          return actual!;
        };
        const visible = await sameAsOriginal();
        expect(visible.item?.id).toBe(item.id);
        expect(visible.version?.id ?? null).toBe(visibility === 'public' ? version.id : null);
        await f.sql(
          `UPDATE store_versions SET revoked_at='2026-11-02T00:00:00Z' WHERE id='${version.id}'`
        );
        expect((await sameAsOriginal()).version).toBeNull();
        expect((await sameAsOriginal()).item?.id).toBe(item.id);
        await f.sql(
          `UPDATE store_versions SET revoked_at='2026-11-02T00:00:00Z' WHERE id='${next.id}'`
        );
        expect(await sameAsOriginal()).toMatchObject({ item: null, version: null });
      })
  );
  it.each(['owner', 'source', 'label', 'artifact', 'manifest'] as const)(
    'rejects current %s corruption when verifying a host version',
    (change) =>
      world(async (f, owner, source) => {
        const definition = nativeAppStoreDescriptions().find(
          (entry) => entry.sourceKey === 'projects'
        )!;
        const { item, version } = await f.catalog.reserveSource(owner, definition);
        expect(await source.verifyHostVersion(owner, item.id, version.id, true)).toEqual(version);
        const statement = {
          owner: `UPDATE store_items SET owner_id='${newEntityId()}' WHERE id='${item.id}'`,
          source: `UPDATE store_source_revisions SET definition_json='{}' WHERE version_id='${version.id}'`,
          label: `UPDATE store_versions SET label='changed' WHERE id='${version.id}'`,
          artifact: `UPDATE store_versions SET artifact_digest='sha256:${'0'.repeat(64)}' WHERE id='${version.id}'`,
          manifest: `UPDATE store_versions SET manifest_json='${JSON.stringify({ ...version.manifest, permissions: [] }).replaceAll("'", "''")}' WHERE id='${version.id}'`
        }[change];
        if (change !== 'owner') await f.allowCorruption();
        await f.sql(statement);
        if (change === 'owner')
          await expect(
            source.verifyHostVersion(owner, item.id, version.id, true)
          ).rejects.toMatchObject({ code: 'app_store_not_found' });
        else expect(await source.verifyHostVersion(owner, item.id, version.id, true)).toBeNull();
      })
  );
  it('preserves missing-version and revoked-version errors at the original host admission boundary', () =>
    world(async (f, owner, source) => {
      const definition = nativeAppStoreDescriptions().find(
        (entry) => entry.sourceKey === 'projects'
      )!;
      const { item, version } = await f.catalog.reserveSource(owner, definition);
      const host = new AppStoreBuiltinHost(
        f.catalog,
        f.installations,
        source,
        {
          owner,
          target: testHost,
          probe: async () => {
            throw new Error('must reject before host probing');
          }
        },
        projectsHostDefinition
      );
      const input = { itemId: item.id, versionId: version.id, host: testHost.host };
      // An incomplete catalog adapter must retain the original missing-record contract.
      const originalSnapshot = f.catalog.getSourceVersion.bind(f.catalog);
      const missing = vi
        .spyOn(f.catalog, 'getSourceVersion')
        .mockImplementationOnce(async (...args) => ({
          ...(await originalSnapshot(...args))!,
          version: null
        }));
      try {
        await expect(host.requireSupported(owner, input, testHost)).rejects.toMatchObject({
          code: 'app_store_not_found'
        });
      } finally {
        missing.mockRestore();
      }
      await f.sql(
        `UPDATE store_versions SET revoked_at='2026-11-02T00:00:00Z' WHERE id='${version.id}'`
      );
      await expect(host.requireSupported(owner, input, testHost, true)).rejects.toMatchObject({
        code: 'app_store_version_revoked'
      });
      await host.dispose();
    }));
  it('keeps installed native bytes independent of current presentation while publication still verifies it', () =>
    world(async (f, owner, source) => {
      const definition = nativeAppStoreDescriptions().find(
        (entry) => entry.sourceKey === 'projects'
      )!;
      const { item, version } = await f.catalog.reserveSource(owner, definition);
      await f.sql(`UPDATE store_items SET name='New presentation' WHERE id='${item.id}'`);
      expect(await source.verifyHostVersion(owner, item.id, version.id)).toBeNull();
      expect(await source.verifyHostVersion(owner, item.id, version.id, true)).toEqual(version);
    }));
  it.each(['2026.11.01.1', '2026.11.01.2'])(
    'advances OS presentation from %s without rewriting published source proofs or installing apps',
    (revision) =>
      world(async (f, owner, source) => {
        const originals = nativeAppStoreDescriptionHistory().filter(
          (entry) => entry.item.kind === 'os-app' && entry.revision === revision
        );
        expect(originals).toHaveLength(4);
        const retained = [];
        for (const definition of originals) {
          const { item, version } = await f.catalog.reserveSource(owner, definition);
          const binding = await publicationBinding(f.catalog, owner, item.id, version.id);
          const evidence = await source.verify(binding);
          expect(evidence).not.toBeNull();
          const published = await f.catalog.publishAdmitted(owner, item.id, version.id, 0, {
            id: newEntityId(),
            acceptedAt: new Date().toISOString(),
            evidence: evidence!
          });
          retained.push({
            item: published,
            version,
            source: await f.catalog.getSource(owner, item.id, version.id),
            admission: await f.catalog.getAdmission(owner, item.id, published.head.revision)
          });
        }
        const initialized = await source.initialize(owner);
        for (const previous of retained) {
          const current = initialized.items.find((entry) => entry.item.id === previous.item.id)!;
          expect(current.version.label).toBe(
            previous.source!.sourceKey === 'calendar' ? '2026.11.03.1' : '2026.11.01.2'
          );
          expect(current.item.head.revision).toBe(
            current.version.id === previous.version.id
              ? 1
              : previous.source!.sourceKey === 'calendar' && revision === '2026.11.01.1'
                ? 3
                : 2
          );
          expect(await f.catalog.getVersion(owner, previous.item.id, previous.version.id)).toEqual(
            previous.version
          );
          expect(await f.catalog.getSource(owner, previous.item.id, previous.version.id)).toEqual(
            previous.source
          );
          expect(
            await f.catalog.getAdmission(owner, previous.item.id, previous.item.head.revision)
          ).toEqual(previous.admission);
          expect(await source.verify(previous.admission!.evidence.binding)).not.toBeNull();
        }
        expect(await new NativeAppStoreSource(f.peer).initialize(owner)).toEqual(initialized);
        expect(await f.installations.list(owner)).toEqual([]);
      })
  );
  it('browses eight user categories without mutating existing domain identities, versions or proofs', () =>
    world(async (f, owner, source) => {
      const initialized = await source.initialize(owner);
      const management = new AppStoreManagementService(f.catalog, f.installations, {
        publication: source
      });
      const retained = await Promise.all(
        initialized.items.map(async ({ item, version }) => ({
          item,
          version,
          source: await f.catalog.getSource(owner, item.id, version.id),
          admission: await f.catalog.getAdmission(owner, item.id, item.head.revision)
        }))
      );
      const builtin = await management.browse(owner, { category: 'builtin-app', limit: 100 });
      expect(builtin).toHaveLength(8);
      expect(builtin.every(({ item }) => item.kind === 'system-app')).toBe(true);
      expect(await management.browse(owner, { kind: 'system-app', limit: 100 })).toEqual(builtin);
      const osApps = await management.browse(owner, { category: 'os-app' });
      expect(osApps.map(({ item }) => item.name).sort()).toEqual(
        ['日历', '相册', '短信', '通讯录'].sort()
      );
      expect(
        osApps.every(
          ({ item, installAvailable }) => item.kind === 'os-app' && installAvailable === false
        )
      ).toBe(true);
      await expect(
        management.createPlan(owner, {
          itemId: osApps[0]!.item.id,
          versionId: osApps[0]!.version.id,
          host: 'desktop',
          versionPolicy: 'fixed',
          configuration: []
        })
      ).rejects.toMatchObject({ code: 'app_store_host_unavailable' });
      expect(
        await management.browse(owner, { category: 'builtin-app', search: '日程', limit: 1 })
      ).toHaveLength(1);
      await expect(
        management.browse(owner, { category: 'os-app', kind: 'system-app' })
      ).rejects.toMatchObject({ code: 'app_store_invalid' });
      const external = await management.browse(owner, { category: 'external-app' });
      expect(external.map(({ item }) => item.name)).toEqual(['飞书']);
      expect(external[0]).toMatchObject({ brandKey: 'feishu' });
      expect(await management.detail(owner, external[0]!.item.id)).toMatchObject({
        brandKey: 'feishu'
      });
      const http = retained.find((entry) => entry.source?.sourceKey === 'http-service')!;
      expect(await management.detail(owner, http.item.id)).toMatchObject({
        item: http.item,
        version: http.version,
        catalogListed: false
      });
      expect(await management.browse(owner, { search: 'HTTP' })).toEqual([]);
      const page = await management.browse(owner, { limit: 16 });
      expect(page).toHaveLength(13);
      expect(page.some((entry) => entry.item.id === http.item.id)).toBe(false);
      expect(await management.browse(owner, { after: page.at(-1)!.item.id })).toEqual([]);
      expect(await source.initialize(owner)).toEqual(initialized);
      for (const before of retained) {
        expect(await f.catalog.getItem(owner, before.item.id)).toEqual(before.item);
        expect(await f.catalog.getVersion(owner, before.item.id, before.version.id)).toEqual(
          before.version
        );
        expect(await f.catalog.getSource(owner, before.item.id, before.version.id)).toEqual(
          before.source
        );
        expect(
          await f.catalog.getAdmission(owner, before.item.id, before.item.head.revision)
        ).toEqual(before.admission);
        expect(await source.verify(before.admission!.evidence.binding)).not.toBeNull();
      }
      expect(await f.installations.list(owner)).toEqual([]);
    }));
  it('publishes eight remaining domains, four OS sources and two external applications with exact immutable data proof and no installations', () =>
    world(async (f, owner, source) => {
      const result = await source.initialize(owner);
      expect(result.items).toHaveLength(14);
      expect(
        result.items.filter((r) => r.item.kind === 'system-app').map((r) => r.item.name)
      ).toEqual([
        '日程',
        '会议',
        '会话与消息',
        '待办',
        '白板',
        '项目与代码',
        '成员与通讯录',
        '通知'
      ]);
      for (const { item, version } of result.items) {
        expect(item.visibility).toBe('owner');
        const mapped = await f.catalog.getSource(owner, item.id, version.id);
        expect(mapped).not.toBeNull();
        const selected = await source.initializeKey(owner, mapped!.sourceKey);
        expect(selected.version.id).toBe(version.id);
        expect(selected.item.head).toEqual(item.head);
        expect(descriptionDigest(mapped!.artifact)).toBe(version.artifactDigest);
        const artifact = JSON.parse(mapped!.artifact);
        expect(artifact).toMatchObject({
          contentKind: 'data-only',
          implementationCodeHashed: false,
          signature: false,
          runtimeHealth: false,
          permissionIntegration:
            mapped!.sourceIdentity === 'keeco.os-descriptions' && mapped!.sourceKey === 'calendar'
              ? 'desktop-agenda-read-v1'
              : 'pending',
          hostPreparation:
            mapped!.sourceIdentity === 'keeco.os-descriptions' && mapped!.sourceKey === 'calendar'
              ? 'desktop-os-calendar-v1'
              : mapped!.sourceKey === 'feishu'
                ? 'desktop-installation-v1'
                : 'pending'
        });
        expect(artifact.manifest).toEqual(version.manifest);
        for (const reference of artifact.implementations) {
          await assertImplementationSymbol(reference.path, reference.symbol);
          expect(reference.operations.length).toBeGreaterThan(0);
          expect(reference.authorization.length).toBeGreaterThan(0);
        }
        const admission = await f.catalog.getAdmission(owner, item.id, item.head.revision);
        expect(admission?.evidence.source).toBe('native-infrastructure');
        expect(admission?.evidence.scan).toBeNull();
        expect(await source.verify(admission!.evidence.binding)).not.toBeNull();
      }
      expect(await f.installations.list(owner)).toEqual([]);
    }));
  it('isolates owners and different source identities/keys despite equal names and bytes', () =>
    world(async (f, owner, source) => {
      const definition = nativeAppStoreDescriptions()[0]!;
      const a = await f.catalog.reserveSource(owner, definition);
      const second = { kind: 'account' as const, id: newEntityId() };
      const b = await f.catalog.reserveSource(second, definition);
      const c = await f.catalog.reserveSource(owner, {
        ...definition,
        sourceIdentity: 'other.product'
      });
      const d = await f.catalog.reserveSource(owner, {
        ...definition,
        sourceKey: 'another-agenda'
      });
      expect(new Set([a, b, c, d].map((r) => r.item.id)).size).toBe(4);
      expect(await f.catalog.getItem(second, a.item.id)).toBeNull();
      expect(await f.catalog.getSource(second, a.item.id, a.version.id)).toBeNull();
      expect(
        await source.verify(await publicationBinding(f.catalog, owner, c.item.id, c.version.id))
      ).toBeNull();
      expect(
        await source.verify(await publicationBinding(f.catalog, owner, d.item.id, d.version.id))
      ).toBeNull();
    }));
  it('converges across independent catalog instances and restarted producers', () =>
    world(async (f, owner, source) => {
      const peer = new NativeAppStoreSource(f.peer);
      const results = await Promise.all([
        source.initialize(owner),
        peer.initialize(owner),
        source.initialize(owner)
      ]);
      const ids = (r: (typeof results)[number]) => r.items.map((v) => [v.item.id, v.version.id]);
      expect(ids(results[1]!)).toEqual(ids(results[0]!));
      expect(ids(await new NativeAppStoreSource(f.peer).initialize(owner))).toEqual(
        ids(results[0]!)
      );
      expect((await f.catalog.listItems(owner)).length).toBe(14);
      for (const { item } of results[0]!.items)
        expect((await f.catalog.getItem(owner, item.id))?.head.revision).toBe(1);
    }));
  it('recovers a crash after atomic reservation and protects unpublished native mappings', () =>
    world(async (f, owner, source) => {
      const definition = nativeAppStoreDescriptions()[0]!;
      const reserved = await f.catalog.reserveSource(owner, definition);
      const management = new AppStoreManagementService(f.catalog, f.installations, {
        publication: source
      });
      expect(await management.browse(owner, {})).toEqual([]);
      for (const operation of [
        () =>
          management.appendVersion(owner, reserved.item.id, {
            ...definition.version,
            label: 'forged'
          }),
        () => management.publish(owner, reserved.item.id, reserved.version.id, 0),
        () => management.withdraw(owner, reserved.item.id, 0),
        () => management.revoke(owner, reserved.item.id, reserved.version.id, 0)
      ])
        await expect(operation()).rejects.toMatchObject({ code: 'app_store_forbidden' });
      const result = await new NativeAppStoreSource(f.peer).initialize(owner);
      expect(result.items[0]?.item.id).toBe(reserved.item.id);
      expect(result.items[0]?.version.id).toBe(reserved.version.id);
    }));
  it('rejects forged publishers, category flags, unmapped content and wrong bindings', () =>
    world(async (f, owner, source) => {
      const definition = nativeAppStoreDescriptions()[0]!;
      const item = await f.catalog.createItem(owner, definition.item);
      const version = await f.catalog.appendVersion(owner, item.id, definition.version);
      const management = new AppStoreManagementService(f.catalog, f.installations, {
        publication: source
      });
      expect(
        await source.verify(await publicationBinding(f.catalog, owner, item.id, version.id))
      ).toBeNull();
      await expect(management.publish(owner, item.id, version.id, 0)).rejects.toMatchObject({
        code: 'app_store_admission_denied'
      });
      await expect(
        management.appendVersion(owner, item.id, {
          ...definition.version,
          label: 'essential',
          manifest: { ...definition.version.manifest, systemEssential: true }
        })
      ).rejects.toMatchObject({ code: 'app_store_forbidden' });
      const reserved = await f.catalog.reserveSource(owner, definition);
      const binding = await publicationBinding(
        f.catalog,
        owner,
        reserved.item.id,
        reserved.version.id
      );
      expect(
        await source.verify({ ...binding, artifactDigest: `sha256:${'0'.repeat(64)}` })
      ).toBeNull();
      expect(await source.verify({ ...binding, manifestDigest: appStoreDigest({}) })).toBeNull();
      expect(
        await source.verify({ ...binding, graph: [], closureDigest: appStoreDigest([]) })
      ).toBeNull();
      const copy = nativeAppStoreDescriptions();
      copy[0]!.item.name = 'tampered';
      expect(nativeAppStoreDescriptions()[0]!.item.name).toBe('日程');
    }));
  it('fails on source content drift and never creates an alternative version for the same revision', () =>
    world(async (f, owner) => {
      const definition = nativeAppStoreDescriptions()[0]!;
      await f.catalog.reserveSource(owner, definition);
      const artifact = definition.artifact + ' ';
      await expect(
        f.catalog.reserveSource(owner, {
          ...definition,
          artifact,
          version: { ...definition.version, artifactDigest: descriptionDigest(artifact) }
        })
      ).rejects.toMatchObject({ code: 'app_store_source_drift' });
      await expect(
        f.catalog.reserveSource(owner, {
          ...definition,
          version: {
            ...definition.version,
            manifest: { ...definition.version.manifest, permissions: ['forged.permission'] }
          }
        })
      ).rejects.toMatchObject({ code: 'app_store_source_drift' });
      expect((await f.catalog.listItems(owner)).length).toBe(1);
    }));
  it('does not resurrect withdrawn heads or revoked versions after restart', () =>
    world(async (f, owner, source) => {
      const initial = await source.initialize(owner),
        first = initial.items[0]!;
      await f.catalog.withdraw(owner, first.item.id, first.item.head.revision);
      const withdrawn = await new NativeAppStoreSource(f.peer).initialize(owner);
      expect(withdrawn.blocked).toEqual([
        {
          sourceKey: 'agenda',
          revision: nativeAppStoreDescriptions()[0]!.revision,
          status: 'withdrawn'
        }
      ]);
      expect(withdrawn.items).toHaveLength(13);
      expect((await f.catalog.getItem(owner, first.item.id))?.head.versionId).toBeNull();
      const other = { kind: 'account' as const, id: newEntityId() },
        initialized = await source.initialize(other),
        target = initialized.items[0]!;
      await f.catalog.revokeVersion(
        other,
        target.item.id,
        target.version.id,
        target.item.head.revision
      );
      const revoked = await new NativeAppStoreSource(f.peer).initialize(other);
      expect(revoked.blocked).toEqual([
        {
          sourceKey: 'agenda',
          revision: nativeAppStoreDescriptions()[0]!.revision,
          status: 'revoked'
        }
      ]);
      expect(revoked.items).toHaveLength(13);
      expect(
        (await f.catalog.getVersion(other, target.item.id, target.version.id))?.revokedAt
      ).not.toBeNull();
    }));
  it('reports admission failure, leaves one protected mapped draft and retries the same identity', () =>
    world(async (f, owner, source) => {
      const fault = vi
        .spyOn(f.catalog, 'publishAdmitted')
        .mockRejectedValueOnce(new Error('isolated admission failure'));
      try {
        await expect(source.initialize(owner)).rejects.toThrow('isolated admission failure');
        const drafts = await f.catalog.listItems(owner);
        expect(drafts).toHaveLength(1);
        expect(drafts[0]!.head).toEqual({ versionId: null, revision: 0 });
        expect(await f.catalog.hasNativeProvenance(owner, drafts[0]!.id)).toBe(true);
        fault.mockRestore();
        const recovered = await new NativeAppStoreSource(f.peer).initialize(owner);
        expect(recovered.items[0]!.item.id).toBe(drafts[0]!.id);
        expect(await f.installations.list(owner)).toEqual([]);
      } finally {
        fault.mockRestore();
      }
    }));
  it('rejects persisted content tampering even when a forged digest matches those bytes', () =>
    world(async (f, owner, source) => {
      const definition = nativeAppStoreDescriptions()[0]!,
        artifact = definition.artifact.replace('snapshot', 'invented-write');
      const reserved = await f.catalog.reserveSource(owner, {
        ...definition,
        artifact,
        version: { ...definition.version, artifactDigest: descriptionDigest(artifact) }
      });
      expect(
        await source.verify(
          await publicationBinding(f.catalog, owner, reserved.item.id, reserved.version.id)
        )
      ).toBeNull();
      await expect(source.initialize(owner)).rejects.toMatchObject({
        code: 'app_store_source_drift'
      });
      expect((await f.catalog.getItem(owner, reserved.item.id))?.head.versionId).toBeNull();
    }));
  it('preserves existing installation intent through initialization', () =>
    world(async (f, owner, source) => {
      const { item, version } = (await source.initialize(owner)).items[0]!;
      const plan = await f.installations.createPlan(
        owner,
        {
          itemId: item.id,
          versionId: version.id,
          host: 'desktop',
          versionPolicy: 'fixed',
          configuration: []
        },
        testHost
      );
      const installed = await f.installations.commit(owner, plan.id, 'isolated-native-install');
      expect(installed.installation.realizationState).toBe('pending');
      for (const action of ['disable', 'uninstall'] as const) {
        const current = await f.installations.get(owner, installed.installation.id);
        await f.installations.control(owner, current!.id, {
          action,
          expectedRevision: current!.controlRevision,
          idempotencyKey: 'isolated-native-' + action
        });
        const before = await f.installations.list(owner);
        await source.initialize(owner);
        expect(await f.installations.list(owner)).toEqual(before);
      }
    }));
  it('requires explicit immutable predecessor progression and preserves old exact source revisions', () =>
    world(async (f, owner, source) => {
      const current = (await source.initialize(owner)).items[0]!,
        definition = nativeAppStoreDescriptions()[0]!;
      const artifact = definition.artifact + '\n';
      const next = {
        ...definition,
        revision: '2026.11.02.1',
        predecessor: definition.revision,
        artifact,
        version: {
          ...definition.version,
          label: '2026.11.02.1',
          artifactDigest: descriptionDigest(artifact)
        }
      };
      await expect(
        f.catalog.reserveSource(owner, { ...next, predecessor: 'unrecognized' })
      ).rejects.toMatchObject({ code: 'app_store_source_drift' });
      const candidate = await f.catalog.reserveSource(owner, next);
      expect(candidate.item.id).toBe(current.item.id);
      expect(candidate.version.id).not.toBe(current.version.id);
      expect(await f.catalog.getVersion(owner, current.item.id, current.version.id)).toEqual(
        current.version
      );
      expect((await f.catalog.getItem(owner, current.item.id))?.head.versionId).toBe(
        current.version.id
      );
      expect(
        await source.verify(
          await publicationBinding(f.catalog, owner, current.item.id, candidate.version.id)
        )
      ).toBeNull(); // A future revision cannot impersonate this code release.
      await f.catalog.withdraw(owner, current.item.id, current.item.head.revision);
      await expect(
        f.catalog.reserveSource(owner, {
          ...next,
          revision: '2026.11.03.1',
          version: { ...next.version, label: '2026.11.03.1' }
        })
      ).rejects.toMatchObject({ code: 'app_store_unpublished' });
    }));
}
