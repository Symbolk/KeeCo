import { existsSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { chromium, type Page } from 'playwright';
import { newEntityId } from '@keeco/ids';
import {
  InMemoryInteractionStore,
  InteractionAuthority,
  LeaseManager
} from '@keeco/interaction-runtime';
import type { Observation, SemanticAction } from '@keeco/interaction-contracts';
import { PlaywrightProvider } from '@keeco/browser-use-playwright';
import { BrowserHumanPort, BrowserUseService, type RunContext } from '@keeco/browser-use';
import { ClientPortService, ControlChannel, ViewGateway } from '@keeco/interaction-view';
import {
  FAKE_AUTHORITY_ACCOUNT,
  FakeAuthoritySource,
  mkLaunchRoot,
  rmLaunchRoot,
  siteDevService,
  startSite,
  type SyntheticSite
} from './helpers/browser-site.js';

/**
 * WP06 slice 2 — the human control port over a REAL pinned Chromium: the
 * CAS-admitted human input runs through the live browser (BrowserHumanPort as
 * the control-channel executor), view facts report the live cdp-screencast
 * transport, resume re-observes through the real driver, and pointer actions
 * quote the live transform revision (transform_stale at the boundary when the
 * page moved under the client).
 */

const chromiumReady = existsSync(chromium.executablePath());
// The human controller is the SAME user the authority dispatches runs as (the
// resource owner — A11): control transfer is between modes of one owner.
const ACCOUNT_HUMAN = FAKE_AUTHORITY_ACCOUNT;

describe.skipIf(!chromiumReady)('WP06 human port (real browser)', () => {
  let site: SyntheticSite;
  let launchRoot: string;
  let store: InMemoryInteractionStore;
  let provider: PlaywrightProvider;
  let service: BrowserUseService;
  let humanPort: BrowserHumanPort;
  let leases: LeaseManager;
  let port: ClientPortService;
  let resourceId: string;
  let observation: Observation;

  beforeAll(async () => {
    site = await startSite();
    launchRoot = await mkLaunchRoot();
    store = new InMemoryInteractionStore();
    provider = new PlaywrightProvider({
      launch: { rootDir: launchRoot, devServices: [siteDevService(site.baseUrl)] },
      attachments: {
        write: async () => ({ attachmentId: newEntityId() }),
        open: async () => ({ refused: 'not-found' })
      }
    });
    service = new BrowserUseService({
      store,
      provider,
      authority: new InteractionAuthority({ source: new FakeAuthoritySource() }),
      node: { nodeId: newEntityId(), authorityDomain: 'wp06-test' }
    });
    const opened = await service.open({
      scope: { tenantId: newEntityId(), workspaceId: newEntityId() },
      context: runContext(),
      url: `${site.baseUrl}/`
    });
    if (!opened.opened) throw new Error('open failed: '.concat(opened.error.message));
    resourceId = opened.resourceId;
    observation = opened.observation;

    humanPort = new BrowserHumanPort({ store, provider });
    leases = new LeaseManager({ store });
    const control = new ControlChannel(store, humanPort, humanPort);
    port = new ClientPortService({
      store,
      leases,
      gateway: new ViewGateway(),
      control,
      subjectId: ACCOUNT_HUMAN,
      context: {
        canResumeRun: async () => true,
        viewFacts: (resource, account) => humanPort.viewFacts(resource, account),
        observeFresh: (resource) => humanPort.observeFresh(resource)
      }
    });
  });

  afterAll(async () => {
    await rmLaunchRoot(launchRoot);
    await site.close();
  });

  function runContext(): RunContext {
    return {
      runId: newEntityId(),
      // The run acts for the SAME user the client port binds (A11): in the
      // production composition the interaction account IS the acting user, so
      // the pre-open run lease and the human controller are one owner.
      subjectId: ACCOUNT_HUMAN,
      policyRevision: 'policy-wp06',
      grantRef: 'grant-wp06'
    };
  }

  function findNode(role: string, name: string): { ref: string } | undefined {
    for (const part of observation.parts) {
      if (part.mode !== 'dom') continue;
      for (const node of part.nodes) {
        if (node.role === role && node.name === name) return { ref: node.ref };
      }
    }
    return undefined;
  }

  it('reports live view facts with the screencast transport at the resource fence', async () => {
    const facts = await humanPort.viewFacts(resourceId, ACCOUNT_HUMAN);
    expect(facts.available).toBe(true);
    expect(facts.viewTransports).toContain('cdp-screencast');
    expect([...facts.grantedPresentation]).toEqual(['zoom']);
    const resource = await store.getResource(resourceId);
    expect(facts.fence).toBe(Number(resource!.fence));
    expect(humanPort.currentTransformRevision(resourceId)).not.toBeNull();
    // No live session → no view, with the honest reason.
    const dead = await humanPort.viewFacts(newEntityId(), ACCOUNT_HUMAN);
    expect(dead.available).toBe(false);
    expect(dead.viewTransports).toEqual([]);
    expect(dead.availabilityReason).toBeTruthy();
  });

  it('runs a takeover → token → human activate against the live browser', async () => {
    const button = findNode('button', '提交');
    expect(button).toBeDefined();
    const taken = await port.takeover(resourceId);
    expect(taken).toEqual({ controlMode: 'human', nodeConfirmed: true, inFlightUnknown: [] });

    const token = await port.controllerToken(resourceId);
    const done = await port.submitAction({
      resourceId,
      controllerToken: token,
      action: {
        kind: 'activate',
        target: {
          observationId: observation.observationId,
          targetRef: button!.ref,
          revision: observation.revision
        }
      }
    });
    if ('refused' in done) throw new Error(`${done.refused.at}/${done.refused.code}`);
    expect(done.receipt.execution).toBe('completed');
    // The click really happened: the page now reports the submission.
    const fresh = await humanPort.observeFresh(resourceId);
    expect(fresh.observationId).not.toBe(observation.observationId);
  });

  it('types consecutive chunks into the focused browser surface using one observation', async () => {
    observation = await humanPort.observeLive(resourceId, ['dom']);
    const field = findNode('textbox', '姓名');
    expect(field).toBeDefined();
    const controllerToken = await port.controllerToken(resourceId);
    const focused = await port.submitAction({
      resourceId,
      controllerToken,
      action: {
        kind: 'activate',
        target: {
          observationId: observation.observationId,
          targetRef: field!.ref,
          revision: observation.revision
        }
      }
    });
    expect(focused).toMatchObject({ receipt: { execution: 'completed' } });
    for (const text of ['Kee', 'Co', '中文']) {
      const typed = await port.submitAction({
        resourceId,
        controllerToken,
        action: {
          kind: 'set_text',
          mode: 'append',
          text,
          target: {
            observationId: observation.observationId,
            targetRef: observation.targetRef,
            revision: observation.revision
          }
        }
      });
      expect(typed).toMatchObject({ receipt: { execution: 'completed' } });
    }
    const observed = await humanPort.observeLive(resourceId, ['dom']);
    const fieldAfter = observed.parts
      .flatMap((part) => (part.mode === 'dom' ? part.nodes : []))
      .find((node) => node.role === 'textbox' && node.name === '姓名');
    expect(fieldAfter?.valuePreview).toBe('KeeCo中文');
  });

  it('refuses agent INPUT during human control while observation stays available (A07)', async () => {
    const field = findNode('textbox', '姓名');
    expect(field).toBeDefined();
    // Read-only eyes stay on: both sides observe during human control.
    const seen = await service.observe({
      context: runContext(),
      resourceId,
      request: { modes: ['dom'] }
    });
    if ('error' in seen) throw new Error(seen.error.message);
    // Input-like agent actions queue (retry) instead of riding the
    // controller lease — no interleaved input, ever.
    const refused = await service.act({
      context: runContext(),
      resourceId,
      invocationId: newEntityId(),
      action: {
        kind: 'set_text',
        target: {
          observationId: observation.observationId,
          targetRef: field!.ref,
          revision: observation.revision
        },
        text: 'agent-must-not-interleave',
        mode: 'replace'
      }
    });
    expect(refused).toMatchObject({ error: { code: 'resource_busy', recovery: 'retry' } });
    // The refusal was honest: the page never received the text.
    const read = await service.read({ context: runContext(), resourceId });
    if ('error' in read) throw new Error(read.error.message);
    expect(read.text).not.toContain('agent-must-not-interleave');
    // Closing is the biggest surface mutation: during human control the
    // agent's browser.close queues (retry) like input — the browser is NOT
    // pulled from under the human controller (WP07 policy decision).
    const closeRefused = await service.stop({ resourceId, reason: 'agent-close' });
    expect(closeRefused).toMatchObject({ error: { code: 'resource_busy', recovery: 'retry' } });
  });

  it('refuses pointer input that quotes a stale transform revision (A26/A27)', async () => {
    const token = await port.controllerToken(resourceId);
    // Quote CURRENT facts: a fresh observation (target revision) plus the
    // live transform revision the channel compares against.
    const reobserved = await service.observe({
      context: runContext(),
      resourceId,
      request: { modes: ['dom'] }
    });
    if ('error' in reobserved) throw new Error(reobserved.error.message);
    const domPart = reobserved.observation.parts.find((part) => part.mode === 'dom');
    const frameRef = domPart && 'frameRef' in domPart ? String(domPart.frameRef) : 'frame:none';
    const liveRevision = humanPort.currentTransformRevision(resourceId);
    expect(liveRevision).not.toBeNull();
    const click: SemanticAction = {
      kind: 'pointer',
      target: {
        observationId: reobserved.observation.observationId,
        targetRef: 'dom:any',
        revision: reobserved.observation.revision
      },
      frameRef,
      transformRevision: liveRevision!,
      x: 10,
      y: 10,
      action: 'click'
    };
    // Quoting the live revision passes the channel and reaches the browser.
    const current = await port.submitAction({ resourceId, controllerToken: token, action: click });
    if ('refused' in current) throw new Error(`${current.refused.at}/${current.refused.code}`);
    expect(current.receipt.execution).toBe('completed');

    // Move the page under the client: a navigation is a frame-topology change,
    // which is exactly what the transform revision counts. Then quote the old
    // revision — refused at the boundary, before any mouse moves.
    const resource = await store.getResource(resourceId);
    const activation = await store.currentActivation(resourceId);
    if (!resource || !activation) throw new Error('resource/activation vanished');
    await provider.navigate(
      {
        resourceId,
        activationId: activation.id,
        generation: Number(activation.generation),
        nodeId: resource.nodeId,
        providerId: resource.launchSpec.providerId,
        providerVersion: resource.launchSpec.providerVersion
      },
      `${site.baseUrl}/upload`
    );
    expect(humanPort.currentTransformRevision(resourceId)).toBeGreaterThan(liveRevision!);
    const stale = await port.submitAction({ resourceId, controllerToken: token, action: click });
    expect(stale).toMatchObject({
      refused: { at: 'control_boundary', code: 'transform_stale' }
    });
  });

  it('hands back with a real re-observation and kills the controller token (§12.2)', async () => {
    const token = await port.controllerToken(resourceId);
    const before = await port.stateFacts(resourceId);
    const resumed = await port.resume(resourceId);
    expect(resumed.controlMode).toBe('agent');
    expect(resumed.observationId).not.toBe(observation.observationId);
    expect(resumed.fence).toBeGreaterThan(before.fence);
    // The handback revoke kills the token at the boundary.
    const late = await port.submitAction({
      resourceId,
      controllerToken: token,
      action: {
        kind: 'activate',
        target: {
          observationId: observation.observationId,
          targetRef: 'dom:any',
          revision: observation.revision
        }
      }
    });
    expect(late).toMatchObject({ refused: { at: 'control_boundary', code: 'lease_dead' } });
  });

  it('hands the surface back to the interrupted agent holder and agent input resumes (A07)', async () => {
    // A second full round trip: the previous test's handback consumed the
    // controller lease, so take over again before handing back.
    await port.takeover(resourceId);
    const resumed = await port.resume(resourceId);
    // The pre-open run lease from beforeAll is the interrupted holder; handback
    // returned it at a new fence on the same activation.
    expect(resumed.regrantedLeaseId).not.toBeNull();
    const active = (await store.listActiveLeases()).find(
      (lease) => lease.resourceId === resourceId
    );
    expect(active?.id).toBe(resumed.regrantedLeaseId);
    expect(active?.mode).toBe('agent');
    expect(active?.holder.kind).toBe('run');

    // Agent INPUT works again — no 'no active lease' deadlock, no busy refusal.
    // The stale-transform test navigated to /upload; return to the form page
    // (same provider call that test used) so the 姓名 field is reachable.
    const resource = await store.getResource(resourceId);
    const activation = await store.currentActivation(resourceId);
    if (!resource || !activation) throw new Error('resource/activation vanished');
    await provider.navigate(
      {
        resourceId,
        activationId: activation.id,
        generation: Number(activation.generation),
        nodeId: resource.nodeId,
        providerId: resource.launchSpec.providerId,
        providerVersion: resource.launchSpec.providerVersion
      },
      `${site.baseUrl}/`
    );
    const fresh = await service.observe({
      context: runContext(),
      resourceId,
      request: { modes: ['dom'] }
    });
    if ('error' in fresh) throw new Error(fresh.error.message);
    const field = fresh.observation.parts
      .filter((part) => part.mode === 'dom')
      .flatMap((part) => part.nodes)
      .find((node) => node.role === 'textbox' && node.name === '姓名');
    expect(field).toBeDefined();
    const resumed1 = await service.act({
      context: runContext(),
      resourceId,
      invocationId: newEntityId(),
      action: {
        kind: 'set_text',
        target: {
          observationId: fresh.observation.observationId,
          targetRef: field!.ref,
          revision: fresh.observation.revision
        },
        text: 'agent-resumed-after-handback',
        mode: 'replace'
      }
    });
    if ('error' in resumed1) throw new Error(resumed1.error.message);
    expect(resumed1.receipt.execution).toBe('completed');
    const read = await service.read({ context: runContext(), resourceId });
    if ('error' in read) throw new Error(read.error.message);
    expect(read.text).toContain('agent-resumed-after-handback');
  });
  it('refuses input when control is handed back while a frame is being grounded', async () => {
    await port.takeover(resourceId);
    const lease = (await store.listActiveLeases()).find(
      (l) => l.resourceId === resourceId && l.mode === 'human'
    )!;
    const fresh = await humanPort.observeLive(resourceId, ['dom']);
    const racing = new BrowserHumanPort({
      store,
      provider,
      prepareAction: async (action) => {
        await port.resume(resourceId);
        return action;
      }
    });
    const answer = await racing.execute({
      controllerToken: {
        token: 'test-token',
        leaseId: lease.id,
        resourceId,
        subjectId: ACCOUNT_HUMAN,
        fence: Number(lease.fence)
      },
      action: {
        kind: 'key',
        keys: ['Enter'],
        target: {
          observationId: fresh.observationId,
          targetRef: fresh.targetRef,
          revision: fresh.revision
        }
      }
    });
    expect(answer).toMatchObject({ refused: { code: 'not_controller' } });
  });
  it('borrows an idle tab for one plugin call and fences input during human control', async () => {
    const run = runContext();
    const opened = await service.open({
      scope: { tenantId: newEntityId(), workspaceId: newEntityId() },
      context: run,
      url: site.baseUrl
    });
    if (!opened.opened) throw Error(opened.error.message);
    const resourceId = opened.resourceId;
    const input = { resourceId, subjectId: ACCOUNT_HUMAN, runId: run.runId, readOnly: false };
    const active = async () =>
      (await store.listActiveLeases()).find((l) => l.resourceId === resourceId);
    const first = (await active())!;
    await leases.release({ leaseId: first.id, expectedFence: first.fence });
    await expect(
      service.withApplicationRunLease(input, async (expectedLeaseId) => {
        const admission = await service.applicationResourceAdmission({ ...input, expectedLeaseId });
        await port.takeover(resourceId);
        await expect(admission.assertCurrent()).rejects.toThrow();
        throw Error('interrupted');
      })
    ).rejects.toThrow('interrupted');
    expect((await active())?.holder.kind).toBe('controller');
    await expect(service.withApplicationRunLease(input, async () => true)).rejects.toThrow(
      'resource_busy'
    );
    const seen = await humanPort.observeLive(resourceId, ['dom']);
    const field = seen.parts
      .flatMap((part) => (part.mode === 'dom' ? part.nodes : []))
      .find((node) => node.name === '姓名');
    if (!field) throw Error('form field missing');
    const typed = await port.submitAction({
      resourceId,
      controllerToken: await port.controllerToken(resourceId),
      action: {
        kind: 'set_text',
        mode: 'replace',
        text: 'human edit',
        target: { observationId: seen.observationId, targetRef: field.ref, revision: seen.revision }
      }
    });
    expect(typed).toMatchObject({ receipt: { execution: 'completed' } });
    expect((await port.resume(resourceId)).regrantedLeaseId).toBeNull();
    expect(await active()).toBeUndefined();
    await expect(
      service.withApplicationRunLease({ ...input, subjectId: newEntityId() }, async () => true)
    ).rejects.toThrow('authorization_revoked');
    const nextRun = { ...input, runId: newEntityId() };
    await service.withApplicationRunLease(nextRun, async (leaseId) => {
      expect((await active())?.id).toBe(leaseId);
      const admission = await service.applicationResourceAdmission({
        ...input,
        expectedLeaseId: leaseId
      });
      expect(admission.binding.activationId).toBe(first.activationId);
      const value = await provider.borrowApplicationPage(
        admission.binding,
        admission.assertCurrent,
        async (page) => (page as Page).getByRole('textbox', { name: '姓名' }).inputValue()
      );
      expect(value).toBe('human edit');
    });
    expect(await active()).toBeUndefined();
  });
});
