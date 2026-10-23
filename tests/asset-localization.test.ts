import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import {
  assetLocalization,
  localizedAsset,
  assetSearchText,
  migrateAssetRecord,
  mergeAssetLocalization,
  assetLocalizationSchema,
  documentAssetLocalization
} from '@keeco/contracts';
import { SqliteDatabase } from '@keeco/storage';
import {
  SkillService,
  SqliteSkillStore,
  canonicalSkillManifest,
  sha256Digest
} from '@keeco/skills';
import { SkillImportService } from '@keeco/skills';
import { registerSkillRoutes } from '../apps/api/src/skill.js';
import { projectDisplay } from '../apps/api/src/plugin-market-display.js';

const translated = {
  name: { zh: '项目文件', en: 'Project files' },
  description: { zh: '浏览目录', en: 'Browse directories' }
};

describe('asset localization', () => {
  it('uses the selected language, retains legacy fallbacks and searches both languages', () => {
    const asset = { ...translated };
    expect(localizedAsset(asset, 'en-US')).toEqual({
      name: 'Project files',
      description: 'Browse directories',
      summary: ''
    });
    expect(localizedAsset(asset, 'zh-CN')).toEqual({
      name: '项目文件',
      description: '浏览目录',
      summary: ''
    });
    expect(localizedAsset(assetLocalization({ name: 'Legacy', nameEn: '' }), 'en-US').name).toBe(
      'Legacy'
    );
    expect(localizedAsset(assetLocalization({ nameZh: '仅有中文' }), 'en-US').name).toBe(
      '仅有中文'
    );
    expect(assetSearchText(asset)).toContain('project files');
    expect(assetSearchText(asset)).toContain('浏览目录');
    expect(assetLocalization({ name: 'legacy' })).toEqual({ name: { zh: 'legacy' } });
    expect(() => assetLocalization({ nameZh: 42 })).toThrow();
  });

  it('preserves protocol extensions through plugin release projections', () => {
    const imported = documentAssetLocalization({
      extensions: { 'keeco.localization': translated }
    });
    const projected = projectDisplay(
      'example',
      'files',
      { product: { name: 'files', ...imported } },
      'revision',
      'digest'
    );
    expect(projected.product).toMatchObject(translated);
    expect(projected.schemaVersion).toBe('keeco.plugin.display/v3');
    expect(
      projectDisplay('example', 'legacy', { product: { name: 'Legacy' } }, 'revision', 'digest')
        .schemaVersion
    ).toBe('keeco.plugin.display/v3');
  });

  it('includes translations in new skill digests without altering old canonical documents', () => {
    const manifest = {
      instructionTemplate: 'Read the directory first.',
      inputSchemaDigest: sha256Digest('{}'),
      outputSchemaDigest: sha256Digest('{}'),
      operations: ['execute']
    };
    const old = canonicalSkillManifest(manifest);
    expect(canonicalSkillManifest({ ...manifest, ...assetLocalization({}) }).digest).toBe(
      old.digest
    );
    expect(old.body).not.toContain('nameZh');
    const bilingual = canonicalSkillManifest({ ...manifest, ...translated });
    expect(bilingual.manifest).toMatchObject(translated);
    expect(canonicalSkillManifest(bilingual.manifest).digest).toBe(bilingual.digest);
    expect(bilingual.digest).not.toBe(old.digest);
    expect(
      canonicalSkillManifest({ ...bilingual.manifest, name: { ...translated.name, en: 'Renamed' } })
        .digest
    ).not.toBe(bilingual.digest);
  });

  it('persists API edits across SQLite reopen and leaves the published snapshot unchanged', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'keeco-localization-'));
    let db = await SqliteDatabase.open(join(directory, 'isolated.sqlite'));
    const app = Fastify();
    try {
      const service = new SkillService(await SqliteSkillStore.open(db));
      registerSkillRoutes(app, {
        service,
        authorize: async () => true,
        resolveActor: () => ({ tenantId: 'isolated-owner', userId: 'author' })
      });
      const response = await app.inject({
        method: 'POST',
        url: '/api/v1/skill',
        payload: {
          key: 'project.files',
          instruction: 'Read files.',
          ...translated
        }
      });
      expect(response.statusCode).toBe(201);
      const saved = response.json();
      expect(saved).toMatchObject(translated);
      const importer = new SkillImportService(
        service,
        async () =>
          '---\nname: imported\ndescription: Original\nmetadata:\n  nameZh: 导入技能\n  nameEn: Imported skill\n  descriptionEn: An imported instruction\n---\nRead files.'
      );
      const imported = await importer.import('isolated-owner', 'author', {
        owner: 'example',
        slug: 'imported'
      });
      expect(await service.getSkill('isolated-owner', { id: imported.projectId })).toMatchObject({
        name: { zh: '导入技能', en: 'Imported skill' }
      });
      expect(
        (await service.getRevision('isolated-owner', imported.revisionId)).manifest
      ).toMatchObject({ name: { en: 'Imported skill' } });
      const revision = await service.getRevision('isolated-owner', saved.latestRevisionId);
      expect(revision.manifest).toMatchObject(translated);
      const update = await app.inject({
        method: 'POST',
        url: `/api/v1/skill/profile?id=${saved.id}`,
        payload: { name: { en: 'Renamed files' }, description: { en: '' } }
      });
      expect(update.statusCode).toBe(200);
      expect(update.json()).toMatchObject({
        name: { ...translated.name, en: 'Renamed files' },
        description: { ...translated.description, en: '' }
      });
      expect(
        (
          await app.inject({
            method: 'POST',
            url: `/api/v1/skill/profile?id=${saved.id}`,
            payload: { nameZh: 1 }
          })
        ).statusCode
      ).toBe(400);
      await app.close();
      await db.close();
      db = await SqliteDatabase.open(join(directory, 'isolated.sqlite'));
      const reopened = new SkillService(await SqliteSkillStore.open(db));
      expect(await reopened.getSkill('isolated-owner', { id: saved.id })).toMatchObject({
        name: { ...translated.name, en: 'Renamed files' }
      });
      expect(await reopened.getRevision('isolated-owner', revision.id)).toEqual(revision);
      await expect(reopened.getSkill('another-owner', { id: saved.id })).rejects.toMatchObject({
        code: 'skill_not_found'
      });
    } finally {
      await app.close();
      await db.close();
      await rm(directory, { recursive: true, force: true });
    }
  });
});

it('upgrades a system skill with translations through a new immutable revision', async () => {
  const { InMemorySkillStore, upsertInstructionSkill } = await import('@keeco/skills');
  const service = new SkillService(new InMemorySkillStore());
  const input = {
    tenantId: 'isolated-owner',
    actor: 'system:localization',
    key: 'builtin.localized',
    name: 'Original',
    description: 'Original description',
    instruction: 'Read authorized files.'
  };
  const old = await upsertInstructionSkill(service, input);
  const revision = await service.getRevision(input.tenantId, old.latestRevisionId!);
  const next = await upsertInstructionSkill(service, { ...input, ...translated });
  expect(next.id).toBe(old.id);
  expect(next).toMatchObject(translated);
  expect(next.latestRevisionId).not.toBe(old.latestRevisionId);
  expect(await service.getRevision(input.tenantId, revision.id)).toEqual(revision);
  expect(
    (await upsertInstructionSkill(service, { ...input, ...translated })).latestRevisionId
  ).toBe(next.latestRevisionId);
});

it('removes old mutable fields, is idempotent and rejects old fields on new profile writes', () => {
  const old = {
    id: 'stable',
    name: 'original',
    nameZh: '名称',
    nameEn: 'Name',
    description: '原说明',
    originalText: { summary: '摘要' }
  };
  const migrated = migrateAssetRecord(old);
  expect(migrated).toEqual({
    id: 'stable',
    name: { zh: '名称', en: 'Name' },
    description: { zh: '原说明' },
    summary: { zh: '摘要' }
  });
  expect(migrateAssetRecord(migrated)).toEqual(migrated);
  expect(() => assetLocalizationSchema.parse({ nameZh: '旧字段' })).toThrow();
  expect(mergeAssetLocalization(migrated, { name: { en: '' } }).name).toEqual({
    zh: '名称',
    en: ''
  });
});

it('migrates a legacy SQLite skill record and keeps its historical revision bytes intact', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'keeco-skill-text-upgrade-'));
  const db = await SqliteDatabase.open(join(directory, 'isolated.sqlite'));
  try {
    const service = new SkillService(await SqliteSkillStore.open(db));
    const skill = await service.createFromInstruction({
      instruction: 'Read authorized files.',
      tenantId: 'migration-owner',
      key: 'legacy',
      name: { zh: '旧技能' },
      description: { zh: '旧描述' },
      actor: 'author'
    });
    const row = (
      await db.query('SELECT state FROM skill_owner_state WHERE tenant_id=?', ['migration-owner'])
    ).rows[0]!;
    const snapshot = JSON.parse(String(row.state));
    const record = snapshot.skills.find(([id]: [string, unknown]) => id === skill.id)[1];
    record.name = '旧技能';
    record.nameEn = 'Legacy skill';
    record.description = '旧描述';
    const original = JSON.stringify(snapshot);
    await db.query('UPDATE skill_owner_state SET state=? WHERE tenant_id=?', [
      original,
      'migration-owner'
    ]);
    const migrated = await service.getSkill('migration-owner', { id: skill.id });
    expect(migrated.name).toEqual({ zh: '旧技能', en: 'Legacy skill' });
    expect(migrated).not.toHaveProperty('nameEn');
    const after = (
      await db.query('SELECT state,revision FROM skill_owner_state WHERE tenant_id=?', [
        'migration-owner'
      ])
    ).rows[0]!;
    expect(JSON.parse(String(after.state)).revisions).toEqual(snapshot.revisions);
    expect(
      (
        await db.query('SELECT state FROM skill_localization_backup WHERE tenant_id=?', [
          'migration-owner'
        ])
      ).rows[0]!.state
    ).toBe(original);
    await service.getSkill('migration-owner', { id: skill.id });
    expect(
      (
        await db.query('SELECT revision FROM skill_owner_state WHERE tenant_id=?', [
          'migration-owner'
        ])
      ).rows[0]!.revision
    ).toBe(after.revision);
  } finally {
    await db.close();
    await rm(directory, { recursive: true, force: true });
  }
});

it('reads canonical skill columns for execution snapshots without the removed localization column', async () => {
  const { createPgSkillMetadataSource } =
    await import('../packages/execution-plane/src/session-advance.js');
  const queries: string[] = [];
  const source = createPgSkillMetadataSource({
    query: async <Row extends Record<string, unknown>>(sql: string) => {
      queries.push(sql);
      return {
        rows: [{ id: 'skill', ...translated, enterprise_provided: true } as unknown as Row]
      };
    }
  });
  expect((await source.describe('owner', ['skill'])).get('skill')).toEqual({
    ...translated,
    enterpriseProvided: true
  });
  expect(queries[0]).not.toContain('s.localization');
});
