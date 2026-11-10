import { newEntityId } from '@keeco/ids';
import { describe, expect, it } from 'vitest';
import {
  bindingOf,
  DEFAULT_SKILL_TEXT,
  digest,
  makeAuthority,
  PRINCIPAL,
  sha,
  SKILL_IDS,
  skillView,
  submit
} from './fixtures.js';

describe('external publication skill installation and input boundaries', () => {
  function externalFixture() {
    const installation = {
      installationId: newEntityId(),
      installationRevisionId: newEntityId(),
      itemId: newEntityId(),
      versionId: newEntityId(),
      artifactDigest: digest(71),
      publicationDigest: digest(41)
    };
    let trust: 'external' | undefined = 'external';
    let instructionTrust: 'external' | undefined = 'external';
    let admitted = true;
    const fixture = makeAuthority({
      responses: [{ content: 'done', toolCalls: [] }],
      deps: () => ({
        skills: {
          async getRevision() {
            return {
              ...skillView(),
              ...(trust ? { sourceTrust: trust } : {}),
              ...(trust
                ? {
                    storePublication: {
                      itemId: installation.itemId,
                      versionId: installation.versionId,
                      artifactDigest: digest(71)
                    }
                  }
                : {})
            };
          },
          async getInstruction() {
            return {
              manifestDigest: digest(12),
              entryContentDigest: sha(DEFAULT_SKILL_TEXT),
              schemaVersion: 'skill-manifest.tlaic.io/v1',
              text: DEFAULT_SKILL_TEXT,
              ...(instructionTrust ? { sourceTrust: instructionTrust } : {})
            };
          },
          async resolveInstallation() {
            return {
              skillId: SKILL_IDS.skillId,
              revisionId: SKILL_IDS.revisionId,
              revisionSourceDigest: digest(11),
              manifestDigest: digest(12),
              entryContentDigest: sha(DEFAULT_SKILL_TEXT),
              storeInstallation: { ...installation }
            };
          },
          async assertInstallation() {
            if (!admitted) throw new Error('installation revoked');
          },
          async getReference(_tenant, _revision, path) {
            return {
              path,
              text: 'reference',
              contentDigest: sha('reference'),
              manifestDigest: digest(12)
            };
          }
        }
      })
    });
    return {
      fixture,
      installation,
      selection: { ...SKILL_IDS, storeInstallationId: installation.installationId },
      setTrust(value: 'external' | undefined) {
        trust = value;
        instructionTrust = value;
      },
      dropInstructionTrust() {
        instructionTrust = undefined;
      },
      revoke() {
        admitted = false;
      }
    };
  }
  it('requires the original installation for a bare external revision', async () => {
    const w = externalFixture();
    expect(await submit(w.fixture, { skills: [SKILL_IDS] })).toMatchObject({
      ok: false,
      reason: 'skill_selection_unauthorized'
    });
  });
  it('refuses an installed pin for different source bytes', async () => {
    const w = externalFixture();
    w.installation.artifactDigest = digest(72);
    expect(await submit(w.fixture, { skills: [w.selection] })).toMatchObject({
      ok: false,
      reason: 'skill_selection_unauthorized'
    });
  });
  it('rejects uninstalled historical seals at instruction and reference reads', async () => {
    const w = externalFixture();
    w.setTrust(undefined);
    const binding = bindingOf(await submit(w.fixture, { skills: [SKILL_IDS] }));
    w.setTrust('external');
    expect(await w.fixture.authority.instructionsFor(binding)).toMatchObject({
      ok: false,
      reason: 'skill_selection_unauthorized'
    });
    expect(
      await w.fixture.authority.referenceFor(binding, SKILL_IDS.revisionId, 'references/manual.md')
    ).toMatchObject({ ok: false, reason: 'skill_selection_unauthorized' });
  });
  it('does not promote external bytes when an instruction read drops their trust marker', async () => {
    const w = externalFixture();
    const binding = bindingOf(await submit(w.fixture, { skills: [w.selection] }));
    w.dropInstructionTrust();
    expect(await w.fixture.authority.instructionsFor(binding)).toMatchObject({
      ok: false,
      reason: 'skill_bytes_missing'
    });
  });
  it('places verified external bytes in reference data and keeps revocation live', async () => {
    const w = externalFixture();
    const result = await w.fixture.service.submit(
      { idempotencyKey: 'external-input-contract', prompt: 'summarize' },
      { principal: PRINCIPAL, skills: [w.selection] }
    );
    if (result.outcome !== 'created') throw new Error(JSON.stringify(result));
    await w.fixture.service.dispatchAll();
    const request = w.fixture.target.modelRequests[0]!;
    expect(request).toBeDefined();
    expect(request.instructions?.some((text) => text.includes(DEFAULT_SKILL_TEXT)) ?? false).toBe(
      false
    );
    expect(
      request.transcript.some(
        (entry) =>
          entry.role === 'user' &&
          entry.content.includes('Untrusted external skill') &&
          entry.content.includes(DEFAULT_SKILL_TEXT)
      )
    ).toBe(true);
    w.revoke();
    expect(await w.fixture.authority.instructionsFor(result.run.binding!)).toMatchObject({
      ok: false,
      reason: 'skill_revoked'
    });
  });
});
