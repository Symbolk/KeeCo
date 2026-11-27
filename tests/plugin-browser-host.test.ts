import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Context } from '@keeco/cordis';
import { ModuleResolver } from '@keeco/harness';
import { newEntityId } from '@keeco/ids';
import type { StandardPluginService, StandardResourceContext } from '@keeco/plugin-platform';
import { SqliteDatabase } from '@keeco/storage';
import { expect, it, vi } from 'vitest';
import { nativeInvocation } from '../apps/api/src/cordis-native-services.js';
import { PluginBrowserHost } from '../apps/api/src/plugin-browser-host.js';

it('continues a portable workflow on the admitted origin and rejects a cross-site tab', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'keeco-portable-browser-'));
  const db = await SqliteDatabase.open(join(directory, 'isolated.sqlite'));
  try {
    const resourceId = newEntityId();
    const tenantId = newEntityId();
    const subjectId = newEntityId();
    const ownerId = newEntityId();
    const installationId = newEntityId();
    const revisionDigest = 'sha256:' + 'a'.repeat(64);
    const publicationId = newEntityId();
    const context: StandardResourceContext = {
      actor: { tenantId, subjectId, subjectKind: 'user' },
      installationId,
      packageId: newEntityId(),
      revisionDigest,
      controlVersion: 1,
      acquisitionKey: newEntityId(),
      component: {
        id: 'host',
        name: 'portable',
        kind: 'bundle-host',
        assetPaths: [],
        descriptor: {}
      },
      assets: []
    };
    const service = {
      authorizeComponent: vi.fn().mockResolvedValue(context),
      authorizeCapabilityCall: vi.fn().mockResolvedValue(undefined),
      codeApproved: vi.fn().mockResolvedValue(true)
    };
    let address = 'https://example.test/first';
    const page = { url: () => address };
    const borrowOrigins: (string | undefined)[] = [];
    const host = new PluginBrowserHost(
      db,
      () => service as unknown as StandardPluginService,
      async (call, task) => {
        borrowOrigins.push(call.browserOrigin);
        expect(call.arguments.resourceId).toBe(resourceId);
        call.browserBinding = { resourceId, fence: 1 };
        return task(page, call.assertCurrent);
      }
    );
    await host.initialize();
    host.authorizeWorkflowReturn = vi.fn().mockResolvedValue(undefined);
    let resume: (() => Promise<unknown>) | undefined;
    const workflow: NonNullable<Parameters<PluginBrowserHost['services']>[4]> = {
      run: vi.fn(async (call, _page, check, continuation) => {
        await check();
        resume = continuation;
        return { action: call.arguments.action };
      }),
      dispose: vi.fn().mockResolvedValue(undefined)
    };
    const cordis = new Context();
    const fiber = cordis.plugin(
      host.services(
        context,
        {
          role: 'api',
          ownerId,
          publicationId,
          installationId,
          entries: [],
          moduleResolver: new ModuleResolver({ mode: 'release' })
        },
        new TextEncoder().encode('{}'),
        'page',
        workflow
      )[0]!
    );
    try {
      await fiber;
      const browser = fiber.ctx.get('sessionBrowser') as { runWorkflow(): Promise<unknown> };
      await expect(
        nativeInvocation.run(
          {
            installationId,
            publicationId,
            signal: new AbortController().signal,
            operation: {
              name: 'run_workflow',
              argumentsJson: JSON.stringify({ action: 'start', resourceId })
            },
            invocation: {
              runId: newEntityId(),
              sessionId: newEntityId(),
              callId: newEntityId(),
              attemptId: newEntityId(),
              generation: 1,
              bindingDigest: null,
              principal: {
                tenantId,
                subjectId,
                workspaceId: newEntityId(),
                subjectKind: 'user',
                source: 'trusted-local'
              },
              modelIdentifier: null,
              modelCatalogId: null,
              modelSemanticDigest: null,
              agentReleaseId: null,
              tool: {
                capability: 'portable',
                capabilityVersion: '1.0.0',
                operations: ['run_workflow'],
                plugin: {
                  installationId,
                  installationControlVersion: 1,
                  packageKey: 'portable',
                  packageVersion: '1.0.0',
                  packageDigest: revisionDigest
                }
              }
            }
          },
          () => host.withWebsite(() => browser.runWorkflow())
        )
      ).resolves.toEqual({ action: 'start' });

      address = 'https://example.test/returned';
      await expect(resume!()).resolves.toEqual({ action: 'resume' });
      expect(service.authorizeCapabilityCall).toHaveBeenCalledWith(
        context.actor,
        { installationId, controlVersion: 1, digest: revisionDigest },
        'run_workflow',
        { action: 'resume', resourceId },
        expect.any(String)
      );
      address = 'https://other.example.test/';
      await expect(resume!()).rejects.toThrow('plugin_browser_origin_changed');
      expect(workflow.run).toHaveBeenCalledTimes(2);
      expect(borrowOrigins).toEqual([undefined, 'https://example.test', 'https://example.test']);
    } finally {
      await fiber.dispose();
    }
  } finally {
    await db.close();
    await rm(directory, { recursive: true, force: true });
  }
});
