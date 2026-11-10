import { type ReleaseSpecView, type SkillRevisionView } from '@keeco/agent-runtime';
import { describe, expect, it } from 'vitest';
import {
  AGENT_IDS,
  bindingOf,
  claimRun,
  DEFAULT_SKILL_TEXT,
  digest,
  makeAuthority,
  PLATFORM_REQUIREMENTS,
  refusalOf,
  releaseView,
  sha,
  SKILL_IDS,
  skillView,
  submit
} from './fixtures.js';
describe('execution-binding release: release-skills', () => {
  it('seals skill pins with all three verified digests', async () => {
    const spec: ReleaseSpecView = {
      instructions: { system: '' },
      executionRequirements: PLATFORM_REQUIREMENTS,
      pluginBindings: [],
      dependencyRequirements: [
        { id: SKILL_IDS.dependencyId, kind: 'skill', revisionDigest: digest(41) }
      ]
    };
    const fixture = makeAuthority({
      release: releaseView({
        spec,
        configuration: {
          models: [],
          skills: [
            {
              dependencyId: SKILL_IDS.dependencyId,
              revisionId: SKILL_IDS.revisionId,
              revisionDigest: digest(41)
            }
          ],
          plugins: []
        }
      })
    });
    fixture.state.skills.set(SKILL_IDS.revisionId, skillView());
    const binding = bindingOf(
      await submit(fixture, {
        agent: { agentId: AGENT_IDS.agentId, installationId: AGENT_IDS.installationId }
      })
    );
    expect(binding.skills).toEqual([
      {
        skillId: SKILL_IDS.skillId,
        revisionId: SKILL_IDS.revisionId,
        revisionSourceDigest: digest(11),
        manifestDigest: digest(12),
        entryContentDigest: sha(DEFAULT_SKILL_TEXT)
      }
    ]);
  });

  it('refuses revoked, unresolved and unverifiable skill revisions', async () => {
    const spec: ReleaseSpecView = {
      instructions: { system: '' },
      executionRequirements: PLATFORM_REQUIREMENTS,
      pluginBindings: [],
      dependencyRequirements: [
        { id: SKILL_IDS.dependencyId, kind: 'skill', revisionDigest: digest(41) }
      ]
    };
    const agent = { agentId: AGENT_IDS.agentId, installationId: AGENT_IDS.installationId };
    const withSkill = (view: SkillRevisionView) => {
      const fixture = makeAuthority({
        release: releaseView({
          spec,
          configuration: {
            models: [],
            skills: [
              {
                dependencyId: SKILL_IDS.dependencyId,
                revisionId: SKILL_IDS.revisionId,
                revisionDigest: digest(41)
              }
            ],
            plugins: []
          }
        })
      });
      fixture.state.skills.set(SKILL_IDS.revisionId, view);
      return fixture;
    };
    for (const publicationDigest of [null, digest(99)]) {
      expect(
        refusalOf(await submit(withSkill(skillView({ publicationDigest })), { agent })).reason
      ).toBe('skill_revoked');
    }
    expect(
      bindingOf(
        await submit(
          withSkill(skillView({ publicationDigest: null, manifestDigest: digest(41) })),
          { agent }
        )
      ).skills[0]?.revisionId
    ).toBe(SKILL_IDS.revisionId);
    expect(refusalOf(await submit(withSkill(skillView({ revoked: true })), { agent })).reason).toBe(
      'skill_revoked'
    );
    expect(
      refusalOf(await submit(withSkill(skillView({ status: 'needs_resolution' })), { agent }))
        .reason
    ).toBe('skill_bytes_missing');
    expect(
      refusalOf(await submit(withSkill(skillView({ entryContentDigest: null })), { agent })).reason
    ).toBe('skill_bytes_missing');
    expect(
      refusalOf(await submit(withSkill(skillView({ manifestDigest: null })), { agent })).reason
    ).toBe('skill_bytes_missing');
  });

  it('refuses a skill config pin whose digest does not match the spec dependency', async () => {
    const spec: ReleaseSpecView = {
      instructions: { system: '' },
      executionRequirements: PLATFORM_REQUIREMENTS,
      pluginBindings: [],
      dependencyRequirements: [
        { id: SKILL_IDS.dependencyId, kind: 'skill', revisionDigest: digest(41) }
      ]
    };
    const fixture = makeAuthority({
      release: releaseView({
        spec,
        configuration: {
          models: [],
          skills: [
            {
              dependencyId: SKILL_IDS.dependencyId,
              revisionId: SKILL_IDS.revisionId,
              revisionDigest: digest(99)
            }
          ],
          plugins: []
        }
      })
    });
    fixture.state.skills.set(SKILL_IDS.revisionId, skillView());
    expect(
      refusalOf(
        await submit(fixture, {
          agent: { agentId: AGENT_IDS.agentId, installationId: AGENT_IDS.installationId }
        })
      ).reason
    ).toBe('missing_service');
  });

  it('revalidation FREEZES sealed skill pins (B07/V92): later revocation or archive does not unpin; drift still refuses', async () => {
    const spec: ReleaseSpecView = {
      instructions: { system: '' },
      executionRequirements: PLATFORM_REQUIREMENTS,
      pluginBindings: [],
      dependencyRequirements: [
        { id: SKILL_IDS.dependencyId, kind: 'skill', revisionDigest: digest(41) }
      ]
    };
    const fixture = makeAuthority({
      release: releaseView({
        spec,
        configuration: {
          models: [],
          skills: [
            {
              dependencyId: SKILL_IDS.dependencyId,
              revisionId: SKILL_IDS.revisionId,
              revisionDigest: digest(41)
            }
          ],
          plugins: []
        }
      })
    });
    fixture.state.skills.set(SKILL_IDS.revisionId, skillView());
    const claim = await claimRun(fixture, {
      key: 'skill-claim-0001',
      agent: { agentId: AGENT_IDS.agentId, installationId: AGENT_IDS.installationId }
    });
    // The pin sealed fixed bytes and source: a LATER revocation (or archive
    // of the owning skill) does not unpin it — the frozen bytes still serve.
    fixture.state.skills.set(SKILL_IDS.revisionId, skillView({ revoked: true }));
    expect(await fixture.authority.revalidateForDispatch(claim)).toEqual({ ok: true });
    fixture.state.skills.set(SKILL_IDS.revisionId, skillView({ skillStatus: 'archived' }));
    expect(await fixture.authority.revalidateForDispatch(claim)).toEqual({ ok: true });
    // Drift from the sealed digests refuses — that is the freeze proof.
    fixture.state.skills.set(SKILL_IDS.revisionId, skillView({ sourceDigest: digest(77) }));
    expect(await fixture.authority.revalidateForDispatch(claim)).toMatchObject({
      ok: false,
      reason: 'skill_revoked'
    });
    // A revision that can no longer be produced at all is missing bytes.
    fixture.state.skills.delete(SKILL_IDS.revisionId);
    expect(await fixture.authority.revalidateForDispatch(claim)).toMatchObject({
      ok: false,
      reason: 'skill_bytes_missing'
    });
  });

  it('seals refuse archived skills and revoked revisions (B07/V92: withdrawal binds NEW contributions)', async () => {
    const spec: ReleaseSpecView = {
      instructions: { system: '' },
      executionRequirements: PLATFORM_REQUIREMENTS,
      pluginBindings: [],
      dependencyRequirements: [
        { id: SKILL_IDS.dependencyId, kind: 'skill', revisionDigest: digest(41) }
      ]
    };
    const agent = { agentId: AGENT_IDS.agentId, installationId: AGENT_IDS.installationId };
    const withSkill = (view: SkillRevisionView) => {
      const fixture = makeAuthority({
        release: releaseView({
          spec,
          configuration: {
            models: [],
            skills: [
              {
                dependencyId: SKILL_IDS.dependencyId,
                revisionId: SKILL_IDS.revisionId,
                revisionDigest: digest(41)
              }
            ],
            plugins: []
          }
        })
      });
      fixture.state.skills.set(SKILL_IDS.revisionId, view);
      return fixture;
    };
    expect(await submit(withSkill(skillView()), { agent })).toMatchObject({ ok: true });
    expect(
      refusalOf(await submit(withSkill(skillView({ skillStatus: 'archived' })), { agent })).reason
    ).toBe('skill_revoked');
    expect(refusalOf(await submit(withSkill(skillView({ revoked: true })), { agent })).reason).toBe(
      'skill_revoked'
    );
  });
});
