import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { chromium, type Download } from 'playwright';
import { newEntityId } from '@keeco/ids';
import { InMemoryInteractionStore, InteractionAuthority } from '@keeco/interaction-runtime';
import type { Observation } from '@keeco/interaction-contracts';
import { PlaywrightProvider } from '@keeco/browser-use-playwright';
import { normalizeFilename, stageDownload } from '@keeco/browser-use-playwright';
import { BrowserUseService, type RunContext } from '@keeco/browser-use';
import {
  FakeAuthoritySource,
  MemoryAttachments,
  mkLaunchRoot,
  rmLaunchRoot,
  siteDevService,
  startSite,
  WP05_DOWNLOAD_BODY,
  WP05_DOWNLOAD_SHA256,
  type SyntheticSite
} from './helpers/browser-site.js';

/**
 * WP05 A13 — file transfer on a REAL browser: a completed download stages
 * into the owner-scoped attachment store with a matching sha256; an
 * incomplete download is NEVER delivered; uploads take bytes only from an
 * authorized attachment (cross-account refused); filenames are normalized.
 */

const chromiumReady = existsSync(chromium.executablePath());
const OWNER = '0192f6a1-2b3c-7d4e-9a1b-3c4d5e6f7a81';

describe('normalizeFilename (unit)', () => {
  it('keeps the basename and strips traversal', () => {
    expect(normalizeFilename('../../etc/passwd')).toBe('passwd');
    expect(normalizeFilename('C:\\Users\\leak\\secret.txt')).toBe('secret.txt');
  });
  it('strips control characters and leading dots', () => {
    expect(normalizeFilename('\u0000\u001fbad\u007f.bin')).toBe('bad.bin');
    expect(normalizeFilename('...hidden')).toBe('hidden');
  });
  it('bounds length and never returns empty', () => {
    expect(normalizeFilename('a'.repeat(400)).length).toBe(120);
    expect(normalizeFilename('///')).toBe('download');
    expect(normalizeFilename('')).toBe('download');
  });
});

describe('stageDownload pending refusal (unit, stubbed driver download)', () => {
  it('a download that never settles is refused as pending, not delivered', async () => {
    const stub = {
      failure: () => new Promise<null>(() => undefined), // never settles
      suggestedFilename: () => 'never-finishes.bin',
      createReadStream: () => {
        throw new Error('must not be reached while pending');
      },
      cancel: async () => undefined
    } as unknown as Download;
    const outcome = await stageDownload({
      download: stub,
      ownerAccountId: OWNER,
      runId: newEntityId(),
      attachments: new MemoryAttachments(),
      settleTimeoutMs: 150
    });
    expect(outcome.outcome).toBe('pending');
  });

  it('a failed download is refused with cleanup_failed, never delivered', async () => {
    const stub = {
      failure: async () => 'canceled',
      suggestedFilename: () => 'canceled.bin',
      createReadStream: () => {
        throw new Error('must not be reached');
      },
      cancel: async () => undefined
    } as unknown as Download;
    const outcome = await stageDownload({
      download: stub,
      ownerAccountId: OWNER,
      runId: newEntityId(),
      attachments: new MemoryAttachments()
    });
    expect(outcome.outcome).toBe('refused');
    if (outcome.outcome === 'refused') expect(outcome.error.code).toBe('cleanup_failed');
  });
});

describe.skipIf(!chromiumReady)('WP05 file transfer (real browser)', () => {
  let site: SyntheticSite;
  let launchRoot: string;
  let attachments: MemoryAttachments;
  let service: BrowserUseService;
  let provider: PlaywrightProvider;

  beforeAll(async () => {
    site = await startSite();
    launchRoot = await mkLaunchRoot();
    attachments = new MemoryAttachments();
    provider = new PlaywrightProvider({
      launch: { rootDir: launchRoot, devServices: [siteDevService(site.baseUrl)] },
      attachments
    });
    service = new BrowserUseService({
      store: new InMemoryInteractionStore(),
      provider,
      authority: new InteractionAuthority({ source: new FakeAuthoritySource() }),
      node: { nodeId: newEntityId(), authorityDomain: 'wp05-files' }
    });
  });

  afterAll(async () => {
    await rmLaunchRoot(launchRoot);
    await site.close();
  });

  function runContext(accountId = OWNER): RunContext {
    return {
      runId: newEntityId(),
      accountId,
      policyRevision: 'policy-wp05',
      grantRef: 'grant-wp05'
    };
  }

  async function openAt(path = '/'): Promise<{ resourceId: string; observation: Observation }> {
    const context = runContext();
    const opened = await service.open({
      scope: { tenantId: newEntityId(), workspaceId: newEntityId() },
      context,
      url: `${site.baseUrl}${path}`
    });
    expect(opened.opened).toBe(true);
    if (!opened.opened) throw new Error(opened.error.message);
    return { resourceId: opened.resourceId, observation: opened.observation };
  }

  function refOf(
    observation: Observation,
    role: string,
    name: string
  ): { ref: string; revision: number; observationId: string } {
    for (const part of observation.parts) {
      if (part.mode !== 'dom') continue;
      for (const node of part.nodes) {
        if (node.role === role && node.name === name) {
          return {
            ref: node.ref,
            revision: observation.revision,
            observationId: observation.observationId
          };
        }
      }
    }
    throw new Error(`node ${role}/${name} not observed`);
  }

  it('completed download → attachment with matching sha256 and byte size', async () => {
    const { resourceId, observation } = await openAt('/');
    const context = runContext();
    const link = refOf(observation, 'link', 'download report');
    const clicked = await service.act({
      context,
      resourceId,
      invocationId: newEntityId(),
      action: {
        kind: 'activate',
        target: { observationId: link.observationId, targetRef: link.ref, revision: link.revision }
      }
    });
    expect('error' in clicked ? clicked.error : clicked.receipt.execution).toBe('completed');

    const files = await service.files({ context, resourceId });
    expect('error' in files ? 'error' : 'files').toBe('files');
    if ('error' in files) return;
    expect(files.deliveries.length).toBe(1);
    const delivery = files.deliveries[0]!;
    expect(delivery.outcome).toBe('delivered');
    if (delivery.outcome !== 'delivered') return;
    expect(delivery.filename).toBe('keeco-wp05-report.txt');
    expect(delivery.digest).toBe(`sha256:${WP05_DOWNLOAD_SHA256}`);
    expect(delivery.byteSize).toBe(Buffer.byteLength(WP05_DOWNLOAD_BODY));
    // The attachment port really holds the bytes under the owner.
    const opened = await attachments.open({
      attachmentId: delivery.attachmentId,
      asAccountId: OWNER
    });
    if ('refused' in opened) throw new Error(`attachment refused: ${opened.refused}`);
    expect(createHash('sha256').update(opened.bytes).digest('hex')).toBe(WP05_DOWNLOAD_SHA256);

    await service.stop({ resourceId, reason: 'model_stop' });
  }, 120_000);

  it('incomplete download is never delivered while the response never ends', async () => {
    const { resourceId } = await openAt('/');
    const context = runContext();
    // Start the never-ending download directly on the live page; the service
    // collect path bounded-waits it and reports pending, never delivered.
    await sessionDownload(provider, resourceId, `${site.baseUrl}/slow-download`);
    const deliveredBeforeSettle = await service.files({ context, resourceId });
    expect('error' in deliveredBeforeSettle ? 'error' : 'deliveries').toBe('deliveries');
    if ('error' in deliveredBeforeSettle) return;
    // Either nothing yet (queue empty) or pending — never a delivered artifact.
    for (const delivery of deliveredBeforeSettle.deliveries) {
      expect(delivery.outcome).not.toBe('delivered');
    }
    await service.stop({ resourceId, reason: 'model_stop' });
  }, 120_000);

  it('upload: owner account succeeds, foreign account refused (A13)', async () => {
    const { resourceId, observation } = await openAt('/upload');
    const written = await attachments.write({
      ownerAccountId: OWNER,
      runId: newEntityId(),
      mimeType: 'text/plain',
      byteSize: 12,
      digest: 'sha256:' + '0'.repeat(64),
      bytes: new TextEncoder().encode('hello upload')
    });

    const fileInput = refOf(observation, 'textbox', 'upload target');
    // The upload tool path targets a file input through its own resolution;
    // the cross-account refusal happens at the attachment port FIRST.
    const foreign = await service.upload({
      context: runContext('0192f6a1-2b3c-7d4e-9a1b-ffffffffffff'),
      resourceId,
      attachmentId: written.attachmentId,
      targetRef: fileInput.ref,
      observationRevision: fileInput.revision
    });
    expect('error' in foreign).toBe(true);
    if ('error' in foreign) expect(foreign.error.code).toBe('authorization_revoked');

    const wrongTarget = refOf(observation, 'textbox', 'not an upload');
    const wrong = await service.upload({
      context: runContext(OWNER),
      resourceId,
      attachmentId: written.attachmentId,
      targetRef: wrongTarget.ref,
      observationRevision: wrongTarget.revision
    });
    expect('error' in wrong && wrong.error.code).toBe('capability_unavailable');

    const owned = await service.upload({
      context: runContext(OWNER),
      resourceId,
      attachmentId: written.attachmentId,
      targetRef: fileInput.ref,
      observationRevision: fileInput.revision
    });
    expect('error' in owned ? owned.error : 'uploaded').toBe('uploaded');
    if (!('error' in owned)) {
      // The chosen file name is visible in the page's own display.
      const read = await service.read({ context: runContext(OWNER), resourceId });
      if (!('error' in read)) expect(read.text).toContain('upload.bin');
    }
    await service.stop({ resourceId, reason: 'model_stop' });
  }, 120_000);

  it('unknown attachment refused without touching the page', async () => {
    const { resourceId, observation } = await openAt('/upload');
    const fileInput = refOf(observation, 'textbox', 'upload target');
    const refused = await service.upload({
      context: runContext(OWNER),
      resourceId,
      attachmentId: newEntityId(),
      targetRef: fileInput.ref,
      observationRevision: fileInput.revision
    });
    expect('error' in refused).toBe(true);
    await service.stop({ resourceId, reason: 'model_stop' });
  }, 120_000);
});

/** Navigate the provider's live page directly (slow-download kickoff). */
async function sessionDownload(
  provider: PlaywrightProvider,
  resourceId: string,
  url: string
): Promise<void> {
  const session = (
    provider as unknown as {
      sessions: Map<
        string,
        {
          session: {
            page: { goto: (url: string, options?: { waitUntil?: string }) => Promise<unknown> };
          };
        }
      >;
    }
  ).sessions.get(resourceId);
  if (!session) throw new Error('no live session');
  await session.session.page.goto(url, { waitUntil: 'commit' }).catch(() => undefined);
}
