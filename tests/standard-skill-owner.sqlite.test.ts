import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { expect, it } from 'vitest';
import { skillAuthorityOf } from '@keeco/execution-plane';
import { bindingOf, makeAuthority, submit } from './execution-binding/fixtures.js';
import { newEntityId } from '@keeco/ids';
import { SqliteDatabase } from '@keeco/storage';
import { ArtifactService, InMemoryArtifactMetaStore, InMemoryBlobStore } from '@keeco/artifacts';
import { StandardPluginService, SqliteStandardPluginStore } from '@keeco/plugin-platform';
import { parseAgentPluginPackage, toStandardPackageSupply, PLUGIN_SCHEMA } from '@keeco/imports';
import { createLocalSkillServices } from '../apps/api/src/local-skills.js';

it('persists standard Skill ownership and fences admission while sealed SQLite runs drain', async () => {
  const root = await mkdtemp(join(tmpdir(), 'keeco-skill-owner-'));
  let db = await SqliteDatabase.open(join(root, 'test.sqlite'));
  try {
    await db.query(
      'CREATE TABLE agent_runs(id TEXT PRIMARY KEY,tenant_id TEXT NOT NULL,status TEXT NOT NULL,binding TEXT)'
    );
    const artifacts = new ArtifactService(new InMemoryArtifactMetaStore(), new InMemoryBlobStore());
    const actor = {
      tenantId: newEntityId(),
      subjectId: newEntityId(),
      subjectKind: 'user' as const
    };
    let skills = await createLocalSkillServices(db, artifacts);
    let mayInvoke = true;
    const setup = async () =>
      new StandardPluginService(
        await SqliteStandardPluginStore.open(db, async (tenantId) => ({
          kind: 'enterprise',
          id: tenantId
        })),
        {
          artifacts,
          authority: {
            authorize: async (current, action) =>
              current.tenantId === actor.tenantId && (action !== 'invoke' || mayInvoke)
          },
          owners: { 'agent-skill': skills.owner }
        }
      );
    let standard = await setup();
    const parsed = parseAgentPluginPackage({
      market: 'agent-plugins',
      files: [
        {
          path: 'plugin.json',
          content: Buffer.from(JSON.stringify({ $schema: PLUGIN_SCHEMA, name: 'sqlite-skill' }))
        },
        {
          path: 'skills/hello/SKILL.md',
          content: Buffer.from(
            '---\nname: hello\ndescription: Say hello\n---\nHello portable skill.'
          )
        }
      ]
    });
    if (!parsed.ok) throw new Error(parsed.error);
    const revision = await standard.importPackage(
      actor,
      toStandardPackageSupply(parsed.pkg),
      'skill-import',
      null
    );
    const installation = await standard.install(actor, {
      packageId: revision.packageId,
      scopeKind: 'user',
      scopeId: actor.subjectId,
      idempotencyKey: 'skill-install'
    });
    const active = await standard.enable(actor, installation.id, installation.controlVersion);
    const snapshot = await standard.inspect(actor, active.id);
    const acquisition = snapshot.control.acquisitions[0]!;
    const publication = await skills.owner.publicationOf(actor.tenantId, acquisition.key);
    expect(publication).toMatch(/^sha256:/);
    const context = {
      actor,
      installationId: active.id,
      packageId: revision.packageId,
      revisionDigest: revision.digest,
      controlVersion: active.controlVersion,
      acquisitionKey: acquisition.key,
      component: revision.components[0]!,
      assets: revision.assets.filter((asset) =>
        revision.components[0]!.assetPaths.includes(asset.path)
      )
    };
    expect(await skills.owner.acquire(context)).toEqual({
      resourceId: acquisition.resourceId,
      acquisitionKey: acquisition.key
    });
    await db.close();
    db = await SqliteDatabase.open(join(root, 'test.sqlite'));
    skills = await createLocalSkillServices(db, artifacts);
    standard = await setup();
    expect(await skills.owner.publicationOf(actor.tenantId, acquisition.key)).toBe(publication);
    expect(await skills.owner.publicationOf(newEntityId(), acquisition.key)).toBeNull();
    const adapter = skillAuthorityOf(skills.service, undefined, standard);
    const revisionId = acquisition.resourceId!;
    const published = await adapter.getRevision(actor.tenantId, revisionId);
    expect(published).toMatchObject({
      standardPlugin: true,
      sourceTrust: 'external',
      publicationDigest: publication
    });
    const scope = { tenantId: actor.tenantId, workspaceId: newEntityId() };
    const principal = {
      ...scope,
      subject: { kind: 'user' as const, id: actor.subjectId },
      source: 'http-session' as const,
      delegatedBy: null
    };
    const selection = [{ skillId: published.skillId, revisionId }];
    const fixture = makeAuthority({ deps: () => ({ scope, skills: adapter }) });
    const foreign = { ...principal, subject: { ...principal.subject, id: newEntityId() } };
    fixture.state.accounts.set(principal.subject.id, 'active');
    fixture.state.accounts.set(foreign.subject.id, 'active');
    expect(await submit(fixture, { principal: foreign, scope, skills: selection })).toMatchObject({
      ok: false,
      reason: 'skill_selection_unauthorized'
    });
    const admitted = bindingOf(await submit(fixture, { principal, scope, skills: selection }));
    expect(await fixture.authority.instructionsFor(admitted)).toMatchObject({
      ok: true,
      instructions: [
        {
          revisionId,
          sourceTrust: 'external',
          text: expect.stringContaining('Hello portable skill.')
        }
      ]
    });
    mayInvoke = false;
    expect(await fixture.authority.instructionsFor(admitted)).toMatchObject({
      ok: false,
      reason: 'skill_selection_unauthorized'
    });
    mayInvoke = true;
    const binding = JSON.stringify({ skills: [{ revisionId: acquisition.resourceId }] });
    const runId = newEntityId();
    await db.query('INSERT INTO agent_runs VALUES(?,?,?,?)', [
      runId,
      actor.tenantId,
      'running',
      binding
    ]);
    const releasing = await standard.disable(actor, active.id, active.controlVersion);
    expect(releasing.observedState).toBe('releasing');
    expect(await fixture.authority.instructionsFor(admitted)).toMatchObject({
      ok: false,
      reason: 'skill_selection_unauthorized'
    });
    await expect(
      db.query('INSERT INTO agent_runs VALUES(?,?,?,?)', [
        newEntityId(),
        actor.tenantId,
        'pending',
        binding
      ])
    ).rejects.toThrow('not accepting new runs');
    expect(
      (await skills.service.getRevision(actor.tenantId, acquisition.resourceId!)).revoked
    ).toBe(false);
    await expect(skills.owner.acquire(context)).rejects.toThrow('released');
    await db.query("UPDATE agent_runs SET status='succeeded' WHERE id=?", [runId]);
    expect(await standard.reconcileTransitions()).toMatchObject({ completed: 1, failed: [] });
    expect((await standard.inspect(actor, active.id)).installation.observedState).toBe(
      'installed_disabled'
    );
    expect(
      (await skills.service.getRevision(actor.tenantId, acquisition.resourceId!)).revoked
    ).toBe(true);
    await expect(skills.owner.acquire(context)).rejects.toThrow('released');
  } finally {
    await db.close();
    await rm(root, { recursive: true, force: true });
  }
});
