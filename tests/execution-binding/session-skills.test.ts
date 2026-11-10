import { type SkillRevisionView, type SkillUseRecorder } from '@keeco/agent-runtime';
import { newEntityId } from '@keeco/ids';
import { describe, expect, it } from 'vitest';
import {
  AGENT_IDS,
  bindingOf,
  DEFAULT_SKILL_TEXT,
  digest,
  makeAuthority,
  refusalOf,
  releaseView,
  sha,
  skillView,
  submit
} from './fixtures.js';

// ---------------------------------------------------------------------------
// US11: session input skill selection (free-run context skills) + hub use facts
// ---------------------------------------------------------------------------

describe('execution-binding authority: session input skill selection (US11)', () => {
  it('seals distinct selected components from one installed application', async () => {
    const installationId = newEntityId(),
      installationRevisionId = newEntityId();
    const components = [0, 1].map(() => ({
      skillId: newEntityId(),
      revisionId: newEntityId(),
      itemId: newEntityId(),
      versionId: newEntityId()
    }));
    const fixture = makeAuthority({
      deps: (state) => ({
        skills: {
          async resolveInstallation(_principal, id, selectedSkillId) {
            const selected = components.find((value) => value.skillId === selectedSkillId);
            if (id !== installationId || !selected) throw new Error('component unavailable');
            const view = state.skills.get(selected.revisionId)!;
            return {
              skillId: selected.skillId,
              revisionId: selected.revisionId,
              revisionSourceDigest: view.sourceDigest,
              manifestDigest: view.manifestDigest,
              entryContentDigest: view.entryContentDigest,
              storeInstallation: {
                installationId,
                installationRevisionId,
                itemId: selected.itemId,
                versionId: selected.versionId,
                artifactDigest: digest(33),
                publicationDigest: view.publicationDigest!
              }
            };
          },
          async assertInstallation(_principal, pin) {
            const selected = components.find((value) => value.skillId === pin.skillId);
            if (
              !selected ||
              pin.storeInstallation?.installationId !== installationId ||
              pin.storeInstallation.itemId !== selected.itemId
            )
              throw new Error('component unavailable');
          },
          async getRevision(_tenantId, id) {
            const view = state.skills.get(id);
            if (!view) throw new Error('revision missing');
            return view;
          },
          async getInstruction(_tenantId, id) {
            const view = state.skills.get(id)!;
            return {
              manifestDigest: view.manifestDigest!,
              entryContentDigest: view.entryContentDigest!,
              schemaVersion: 'skill-manifest.tlaic.io/v1',
              text: DEFAULT_SKILL_TEXT
            };
          }
        }
      })
    });
    for (const component of components)
      fixture.state.skills.set(component.revisionId, selectionView(component.skillId));
    const selections = components.map(({ skillId, revisionId }) => ({
      skillId,
      revisionId,
      storeInstallationId: installationId
    }));
    const accepted = bindingOf(await submit(fixture, { skills: selections }));
    expect(
      accepted.skills.map((pin) => [pin.skillId, pin.revisionId, pin.storeInstallation?.itemId])
    ).toEqual(
      components.map((component) => [component.skillId, component.revisionId, component.itemId])
    );
    expect(bindingOf(await submit(fixture, { skills: selections, existing: accepted }))).toEqual(
      accepted
    );
    expect(fixture.state.modelCalls).toEqual([]);
  });

  it('resolves an installed selection for new work while preserving accepted pins after an update', async () => {
    const skillId = newEntityId(),
      oldRevision = newEntityId(),
      nextRevision = newEntityId();
    const installationId = newEntityId(),
      itemId = newEntityId();
    let revisionId = oldRevision;
    let revoked = false;
    let resolutions = 0;
    const fixture = makeAuthority({
      deps: (state) => ({
        skills: {
          async resolveInstallation(_principal, id) {
            resolutions++;
            if (revoked || id !== installationId) throw new Error('installation unavailable');
            const view = state.skills.get(revisionId)!;
            return {
              skillId,
              revisionId,
              revisionSourceDigest: view.sourceDigest,
              manifestDigest: view.manifestDigest,
              entryContentDigest: view.entryContentDigest,
              storeInstallation: {
                installationId,
                itemId,
                installationRevisionId: newEntityId(),
                versionId: newEntityId(),
                artifactDigest: digest(33),
                publicationDigest: view.publicationDigest!
              }
            };
          },
          async assertInstallation(_principal, pin) {
            if (revoked || pin.storeInstallation?.installationId !== installationId)
              throw new Error('installation unavailable');
          },
          async getRevision(_tenantId, id) {
            const view = state.skills.get(id);
            if (!view) throw new Error('revision missing');
            return view;
          },
          async getInstruction(_tenantId, id) {
            const view = state.skills.get(id)!;
            return {
              manifestDigest: view.manifestDigest!,
              entryContentDigest: view.entryContentDigest!,
              schemaVersion: 'skill-manifest.tlaic.io/v1',
              text: DEFAULT_SKILL_TEXT
            };
          }
        }
      })
    });
    fixture.state.skills.set(oldRevision, selectionView(skillId));
    fixture.state.skills.set(nextRevision, selectionView(skillId, { sourceDigest: digest(22) }));
    const skills = [{ skillId, revisionId: oldRevision, storeInstallationId: installationId }];
    const accepted = bindingOf(await submit(fixture, { skills }));
    revisionId = nextRevision;
    const updated = bindingOf(await submit(fixture, { skills }));
    expect(updated.skills[0]?.revisionId).toBe(nextRevision);
    expect(updated.skills[0]?.revisionSourceDigest).toBe(digest(22));
    const resolutionCount = resolutions;
    expect(bindingOf(await submit(fixture, { skills, existing: accepted }))).toEqual(accepted);
    expect(bindingOf(await submit(fixture, { skills, existing: updated }))).toEqual(updated);
    expect(resolutions).toBe(resolutionCount);
    expect(
      bindingOf(
        await submit(fixture, {
          skills: [{ skillId, revisionId: oldRevision }]
        })
      ).skills[0]?.revisionId
    ).toBe(oldRevision);
    expect(
      refusalOf(
        await submit(fixture, {
          skills: [{ ...skills[0]!, skillId: newEntityId() }]
        })
      ).reason
    ).toBe('skill_selection_unauthorized');
    expect(
      refusalOf(
        await submit(fixture, {
          skills: [{ ...skills[0]!, storeInstallationId: newEntityId() }],
          existing: updated
        })
      ).reason
    ).toBe('skill_selection_unauthorized');
    revoked = true;
    expect(refusalOf(await submit(fixture, { skills })).reason).toBe('skill_revoked');
    expect(refusalOf(await submit(fixture, { skills, existing: accepted })).reason).toBe(
      'skill_revoked'
    );
    expect(fixture.state.modelCalls).toEqual([]);
  });

  /** A revision keyed under an arbitrary id, owning skill id included. */
  function selectionView(
    skillId: string,
    options: Parameters<typeof skillView>[0] = {}
  ): SkillRevisionView {
    return { ...skillView(options), skillId };
  }

  it('seals server-owned selections with every verified digest', async () => {
    const fixture = makeAuthority();
    fixture.state.skills.set('srev_selected01', selectionView('skl_selected01'));
    const binding = bindingOf(
      await submit(fixture, {
        skills: [{ skillId: 'skl_selected01', revisionId: 'srev_selected01' }]
      })
    );
    expect(binding.skills).toEqual([
      {
        skillId: 'skl_selected01',
        revisionId: 'srev_selected01',
        revisionSourceDigest: digest(11),
        manifestDigest: digest(12),
        entryContentDigest: sha(DEFAULT_SKILL_TEXT)
      }
    ]);
  });

  it('refuses a new seal when the skill requires a disabled plugin', async () => {
    const fixture = makeAuthority({
      deps: () => ({ pluginEnabled: async (key) => key !== 'keeco-office' })
    });
    fixture.state.skills.set('srev_office01', {
      ...selectionView('skl_office01'),
      pluginKeys: ['keeco-office']
    });
    expect(
      refusalOf(
        await submit(fixture, {
          skills: [{ skillId: 'skl_office01', revisionId: 'srev_office01' }]
        })
      ).reason
    ).toBe('skill_plugin_unavailable');
  });

  it('seals a plugin-keyed skill when that plugin is enabled', async () => {
    const fixture = makeAuthority({
      deps: () => ({ pluginEnabled: async () => true })
    });
    fixture.state.skills.set('srev_office02', {
      ...selectionView('skl_office02'),
      pluginKeys: ['keeco-office']
    });
    const binding = bindingOf(
      await submit(fixture, {
        skills: [{ skillId: 'skl_office02', revisionId: 'srev_office02' }]
      })
    );
    expect(binding.skills.map((skill) => skill.skillId)).toEqual(['skl_office02']);
  });

  it('refuses a plugin-keyed skill when enablement cannot be verified', async () => {
    const fixture = makeAuthority();
    fixture.state.skills.set('srev_office03', {
      ...selectionView('skl_office03'),
      pluginKeys: ['keeco-meeting']
    });
    expect(
      refusalOf(
        await submit(fixture, {
          skills: [{ skillId: 'skl_office03', revisionId: 'srev_office03' }]
        })
      ).reason
    ).toBe('missing_service');
  });

  it('seals multiple selections in the submitted order', async () => {
    const fixture = makeAuthority();
    fixture.state.skills.set('srev_sel_a', selectionView('skl_sel_a'));
    fixture.state.skills.set('srev_sel_b', selectionView('skl_sel_b'));
    const binding = bindingOf(
      await submit(fixture, {
        skills: [
          { skillId: 'skl_sel_b', revisionId: 'srev_sel_b' },
          { skillId: 'skl_sel_a', revisionId: 'srev_sel_a' }
        ]
      })
    );
    expect(binding.skills.map((skill) => skill.skillId)).toEqual(['skl_sel_b', 'skl_sel_a']);
  });

  it('refuses a selection whose revision belongs to another skill', async () => {
    const fixture = makeAuthority();
    fixture.state.skills.set('srev_other_owner', selectionView('skl_somebody_else'));
    expect(
      refusalOf(
        await submit(fixture, {
          skills: [{ skillId: 'skl_selected01', revisionId: 'srev_other_owner' }]
        })
      ).reason
    ).toBe('skill_selection_unauthorized');
  });

  it('refuses missing, revoked, unresolved, archived and unverifiable selections', async () => {
    const missing = makeAuthority();
    expect(
      refusalOf(
        await submit(missing, {
          skills: [{ skillId: 'skl_ghost', revisionId: 'srev_ghost' }]
        })
      ).reason
    ).toBe('skill_revoked');

    const withView = (view: SkillRevisionView, revisionId = 'srev_under_test') => {
      const fixture = makeAuthority();
      fixture.state.skills.set(revisionId, view);
      return fixture;
    };
    const skillId = 'skl_under_test';
    expect(
      refusalOf(
        await submit(withView(selectionView(skillId, { revoked: true })), {
          skills: [{ skillId, revisionId: 'srev_under_test' }]
        })
      ).reason
    ).toBe('skill_revoked');
    expect(
      refusalOf(
        await submit(withView(selectionView(skillId, { status: 'needs_resolution' })), {
          skills: [{ skillId, revisionId: 'srev_under_test' }]
        })
      ).reason
    ).toBe('skill_bytes_missing');
    // B07/V92: an archived owning skill contributes nothing to NEW seals.
    expect(
      refusalOf(
        await submit(withView(selectionView(skillId, { skillStatus: 'archived' })), {
          skills: [{ skillId, revisionId: 'srev_under_test' }]
        })
      ).reason
    ).toBe('skill_revoked');
    expect(
      refusalOf(
        await submit(withView(selectionView(skillId, { entryContentDigest: null })), {
          skills: [{ skillId, revisionId: 'srev_under_test' }]
        })
      ).reason
    ).toBe('skill_bytes_missing');
    expect(
      refusalOf(
        await submit(withView(selectionView(skillId, { manifestDigest: null })), {
          skills: [{ skillId, revisionId: 'srev_under_test' }]
        })
      ).reason
    ).toBe('skill_bytes_missing');
  });

  it('refuses selections whose bytes fail the digest cross-check', async () => {
    const fixture = makeAuthority();
    fixture.state.skills.set('srev_tampered', selectionView('skl_tampered'));
    fixture.state.skillTexts.set('srev_tampered', 'bytes that do not match the pinned digest');
    expect(
      refusalOf(
        await submit(fixture, {
          skills: [{ skillId: 'skl_tampered', revisionId: 'srev_tampered' }]
        })
      ).reason
    ).toBe('skill_bytes_missing');
  });

  it('fails closed when the skills authority is unavailable', async () => {
    const fixture = makeAuthority({ deps: () => ({ skills: null }) });
    expect(
      refusalOf(
        await submit(fixture, {
          skills: [{ skillId: 'skl_noauth', revisionId: 'srev_noauth' }]
        })
      ).reason
    ).toBe('missing_service');
  });

  it('an installed-agent publication owns its skills; a request may not add pins', async () => {
    const fixture = makeAuthority({ release: releaseView() });
    fixture.state.skills.set('srev_agent_side', selectionView('skl_agent_side'));
    expect(
      refusalOf(
        await submit(fixture, {
          agent: { agentId: AGENT_IDS.agentId, installationId: AGENT_IDS.installationId },
          skills: [{ skillId: 'skl_agent_side', revisionId: 'srev_agent_side' }]
        })
      ).reason
    ).toBe('skill_selection_unauthorized');
  });

  it('a continuation may subset its sealed skills but never expand or change them', async () => {
    const fixture = makeAuthority();
    fixture.state.skills.set('srev_cont_a', selectionView('skl_cont_a'));
    fixture.state.skills.set('srev_cont_b', selectionView('skl_cont_b'));
    const sealed = bindingOf(
      await submit(fixture, {
        skills: [{ skillId: 'skl_cont_a', revisionId: 'srev_cont_a' }]
      })
    );
    // Same selection replays.
    expect(
      bindingOf(
        await submit(fixture, {
          existing: sealed,
          skills: [{ skillId: 'skl_cont_a', revisionId: 'srev_cont_a' }]
        })
      ).skills
    ).toEqual(sealed.skills);
    // Expanding the sealed set refuses.
    expect(
      refusalOf(
        await submit(fixture, {
          existing: sealed,
          skills: [
            { skillId: 'skl_cont_a', revisionId: 'srev_cont_a' },
            { skillId: 'skl_cont_b', revisionId: 'srev_cont_b' }
          ]
        })
      ).reason
    ).toBe('skill_selection_unauthorized');
    // Subsetting (none carried) is allowed — only expansion is refused.
    expect(bindingOf(await submit(fixture, { existing: sealed })).skills).toEqual(sealed.skills);
  });

  it('records read/applied use facts from real dispatch evidence and swallows recorder errors', async () => {
    const facts: Parameters<SkillUseRecorder['record']>[0][] = [];
    let failNext = false;
    const recorder: SkillUseRecorder = {
      async record(fact) {
        if (failNext) throw new Error('recorder store down');
        facts.push(fact);
      }
    };
    const fixture = makeAuthority({ deps: () => ({ skillUses: recorder }) });
    fixture.state.skills.set('srev_facts', selectionView('skl_facts'));
    const binding = bindingOf(
      await submit(fixture, {
        skills: [{ skillId: 'skl_facts', revisionId: 'srev_facts' }]
      })
    );
    const assembled = await fixture.authority.instructionsFor(binding, { runId: 'run_facts01' });
    if (!assembled.ok) throw new Error(`instructionsFor refused: ${assembled.reason}`);
    expect(assembled.instructions).toEqual([
      { revisionId: 'srev_facts', text: DEFAULT_SKILL_TEXT }
    ]);
    // Fire-and-forget: let the microtasks settle before asserting.
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(facts).toEqual([
      {
        useKind: 'read',
        tenantId: binding.principal.tenantId,
        principal: { kind: binding.principal.subject.kind, id: binding.principal.subject.id },
        runId: 'run_facts01',
        skillId: 'skl_facts',
        revisionId: 'srev_facts',
        manifestDigest: digest(12),
        entryContentDigest: sha(DEFAULT_SKILL_TEXT)
      },
      {
        useKind: 'applied',
        tenantId: binding.principal.tenantId,
        principal: { kind: binding.principal.subject.kind, id: binding.principal.subject.id },
        runId: 'run_facts01',
        skillId: 'skl_facts',
        revisionId: 'srev_facts',
        manifestDigest: digest(12),
        entryContentDigest: sha(DEFAULT_SKILL_TEXT)
      }
    ]);
    // A failing recorder never fails the assembly.
    failNext = true;
    const again = await fixture.authority.instructionsFor(binding, { runId: 'run_facts02' });
    expect(again.ok).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
});
