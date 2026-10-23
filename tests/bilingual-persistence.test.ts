import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { expect, it } from 'vitest';
import { newEntityId } from '@keeco/ids';
import { SqliteDatabase } from '@keeco/storage';
import { SqliteModelCatalogStore } from '@keeco/model-gateway';
import { readDesktopSettings, writeDesktopSettings } from '../apps/desktop/src/config-bootstrap.js';
import { bundledPluginDocumentation } from '../apps/api/src/bundled-plugin-documentation.js';
it('round-trips both model names across a SQLite reopen and preserves legacy literal names', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'keeco-bilingual-'));
  let db: SqliteDatabase | undefined;
  try {
    const account = newEntityId(),
      tenantId = newEntityId(),
      userId = newEntityId();
    const resolver = { resolveAccountId: async () => account };
    db = await SqliteDatabase.open(join(dir, 'test.sqlite'));
    let store = new SqliteModelCatalogStore(db, resolver);
    await store.initialize();
    const input = {
      tenantId,
      userId,
      modelScope: 'personal' as const,
      defaultModelId: 'vendor/model',
      defaultModelName: { zh: '双语模型', en: 'Bilingual model' }
    };
    await store.savePreference(input);
    await db.close();
    db = await SqliteDatabase.open(join(dir, 'test.sqlite'));
    store = new SqliteModelCatalogStore(db, resolver);
    expect((await store.getPreference(tenantId, userId, 'personal'))?.defaultModelName).toEqual(
      input.defaultModelName
    );
    await store.savePreference({ ...input, defaultModelName: 'Legacy literal name' });
    expect((await store.getPreference(tenantId, userId, 'personal'))?.defaultModelName).toBe(
      'Legacy literal name'
    );
  } finally {
    try {
      await db?.close();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }
});
it('persists the host language even with the default data directory', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'keeco-language-'));
  try {
    const path = join(dir, 'settings.json');
    await writeDesktopSettings(path, { v: 1, dataRoot: null, language: 'en-US' }, process.platform);
    expect(await readDesktopSettings(path)).toEqual({ v: 1, dataRoot: null, language: 'en-US' });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
it('serves separately declared English help bodies with their own verifiable digest', () => {
  for (const key of ['automation', 'office', 'agent-creator', 'skill-optimizer']) {
    const docs = bundledPluginDocumentation(key),
      en = docs.find((d) => d.documentPath === 'README.md' && d.language === 'en'),
      zh = docs.find((d) => d.path === 'README.md');
    expect(en).toBeDefined();
    expect(zh).toBeDefined();
    expect(en?.content).not.toBe(zh?.content);
    expect(en?.digest).toBe('sha256:' + createHash('sha256').update(en!.content).digest('hex'));
  }
});
it('provides actionable English startup diagnostics without echoing unsafe input', async () => {
  const { startupDiagnostic } = await import('../apps/desktop/src/startup-diagnostic.js');
  expect(startupDiagnostic('desktop_data_root_unwritable', 'en-US').action).toContain(
    'permissions'
  );
  expect(startupDiagnostic('backend_start_timeout', 'en-US').action).toContain(
    'Keep the database and keychain'
  );
  expect(JSON.stringify(startupDiagnostic('secret=/private/key', 'en-US'))).not.toContain(
    '/private/key'
  );
});
