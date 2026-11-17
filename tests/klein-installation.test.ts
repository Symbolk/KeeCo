import type { Page } from 'playwright';
import { describe, it, expect } from 'vitest';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { readHostBundle } from '@keeco/plugins/composition';
import { createServer } from 'node:http';
import { newEntityId } from '@keeco/ids';
import { toBundlePackageSupply } from '@keeco/imports';
import { createHash } from 'node:crypto';
import { configSchema } from '@keeco/config';
import { startPersonalLocal } from '../apps/api/src/local-entry.js';
import { applicationDomains } from '@keeco/execution-plane';
import { invokeNativePeerTool } from './helpers/native-peer-tool.js';
import { isolatedHostKey } from './helpers/isolated-host-key.js';
import { hostPluginBinding } from './helpers/host-plugin.js';

// Reproduce a pending receipt from the previous generator without downloading upstream code.
async function stagePlane(root: string, installationId: string, projectId: string, source: string) {
  const { supply } = await readHostBundle('klein');
  const asset = (path: string) =>
    Buffer.from(supply.files.find((file) => file.path === path)!.content);
  const fixture = (name: string) =>
    readFile(new URL('./fixtures/klein-v1/' + name, import.meta.url));
  const profile = JSON.parse((await fixture('plane.json')).toString());
  const lock = JSON.parse(asset('compiler/upstream.lock.json').toString());
  const compiledPluginId = newEntityId();
  const evidence = join(root, 'application-engine-evidence', installationId);
  const output = join(evidence, 'compiled', compiledPluginId);
  const tools = profile.exports.map((request: { method: string; path: string }, i: number) => ({
    name: ['plane_workspaces', 'plane_projects', 'plane_project'][i],
    description: 'Read Plane data',
    request: { method: request.method, path: request.path },
    inputSchema: {
      type: 'object',
      properties: Object.fromEntries(
        [...request.path.matchAll(/\{(\w+)\}/g)].map((m) => [m[1], { type: ['string', 'number'] }])
      ),
      required: [...request.path.matchAll(/\{(\w+)\}/g)].map((m) => m[1]),
      additionalProperties: false
    },
    outputSchema: {
      type: 'object',
      properties: { data: {} },
      required: ['data'],
      additionalProperties: false
    }
  }));
  await mkdir(join(output, 'contracts'), { recursive: true });
  await writeFile(join(output, 'contracts/catalog.json'), JSON.stringify({ tools }));
  const { packageFiles } = await import(
    new URL('../packages/plugins/bundles/klein/compiler/compile-plugin.mjs', import.meta.url).href
  );
  const { bundleLayout } = await import(
    new URL('../packages/plugins/bundles/klein/compiler/bundle-layout.mjs', import.meta.url).href
  );
  for (const [path, value] of Object.entries(bundleLayout(profile)))
    await writeFile(join(output, path), JSON.stringify(value));
  await mkdir(join(output, 'skills/use-compiled-plugin'), { recursive: true });
  await writeFile(join(output, 'index.mjs'), await fixture('plugin.mjs'));
  await writeFile(join(output, 'skills/use-compiled-plugin/SKILL.md'), await fixture('SKILL.md'));
  const sha = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
  await writeFile(
    join(output, 'provenance.json'),
    JSON.stringify({
      schema: 'keeco.klein-plugin/1',
      profile,
      commits: { compiler: lock.compiler.commit, source: null },
      compilerPatchSha256: sha(asset('compiler/patches/compiler-service-classes.patch')),
      catalogSha256: sha(await readFile(join(output, 'contracts/catalog.json'))),
      sourceHashes: { 'package.json': sha(await readFile(join(source, 'package.json'))) },
      exports: tools.map((t: { name: string }) => t.name)
    })
  );
  const files: { path: string; contentBase64: string }[] = await packageFiles(output);
  const generated = toBundlePackageSupply(
    files.map((f) => ({ path: f.path, content: Buffer.from(f.contentBase64, 'base64') }))
  );
  expect(generated.originalManifest.keywords).toEqual(['灵玑', 'Klein']);
  expect(generated.components.map((c) => c.kind)).toEqual(['bundle-host']);
  expect(generated.packageKey).toBe('plane');
  expect(generated.originalManifest.keeco).toMatchObject({ generatedBy: 'Klein' });
  expect(generated.originalManifest).not.toHaveProperty('dependencies');
  expect(
    files
      .map((f) => f.path)
      .filter((path) => path.endsWith('.mjs') || path.endsWith('.py') || path === 'app.yaml')
  ).toEqual(['index.mjs']);
  await mkdir(join(evidence, 'receipts'), { recursive: true });
  await writeFile(
    join(evidence, 'receipts', compiledPluginId + '.json'),
    JSON.stringify({
      id: compiledPluginId,
      projectId,
      pluginName: profile.name,
      artifactDigest: generated.digest
    })
  );
  return {
    compiledPluginId,
    digest: generated.digest,
    files,
    tools: tools.map((tool: { name: string }) => tool.name)
  };
}

describe('shipped Klein lifecycle', () => {
  it('installs and runs Plane independently after uninstalling Klein and restarting without the authoring host', async () => {
    const root = await mkdtemp(join(tmpdir(), 'klein-install-'));
    const source = join(root, 'plane');
    const actualSource = process.env.KLEIN_PLANE_SOURCE;
    const compilerRoot = process.env.KLEIN_COMPILER_ROOT;
    const python = process.env.KLEIN_PYTHON;
    if (actualSource) {
      await cp(actualSource, source, {
        recursive: true,
        filter: (path) => !path.endsWith('/.git') && !path.endsWith('/node_modules')
      });
    } else {
      await mkdir(source);
      await writeFile(join(source, 'package.json'), JSON.stringify({ name: 'plane' }));
    }
    const projectName = JSON.parse(await readFile(join(source, 'package.json'), 'utf8')).name;
    const project = { id: newEntityId(), name: 'Isolated Plane project' };
    const site = createServer((req, res) => {
      if (req.url === '/') {
        res.writeHead(200, {
          'Content-Type': 'text/html',
          'Set-Cookie': 'plane_session=isolated; HttpOnly; SameSite=Strict'
        });
        res.end('<title>Plane</title>');
        return;
      }
      const routes = new Map<string, unknown>([
        ['/api/users/me/workspaces/', [{ slug: 'team one' }]],
        ['/api/workspaces/team%20one/projects/', [project]],
        [`/api/workspaces/team%20one/projects/${project.id}/`, project]
      ]);
      const ok =
        req.method === 'GET' &&
        req.headers.cookie === 'plane_session=isolated' &&
        routes.has(req.url!);
      res.writeHead(ok ? 200 : 403, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(ok ? routes.get(req.url!) : {}));
    });
    await new Promise<void>((resolve) => site.listen(0, '127.0.0.1', resolve));
    const fixturePort = (site.address() as { port: number }).port;
    const config = configSchema.parse({
      personal: { dataRoot: join(root, 'data') },
      artifacts: { directory: join(root, 'attachments') },
      browserUse: {
        launchRoot: join(root, 'browser'),
        headless: true,
        devServices: [{ host: '127.0.0.1', port: fixturePort, label: 'isolated Plane' }]
      },
      identity: {
        mode: 'local-default',
        localOrigin: 'http://127.0.0.1',
        cookieName: 'isolated_klein'
      },
      logging: { level: 'error' }
    });
    const options = {
      admissionRuns: true,
      ...(compilerRoot
        ? {
            kleinToolchain: {
              compilerRoot,
              ...(python ? { python } : {}),
              ...(process.env.KLEIN_RUNTIME_ROOT
                ? { runtimeRoot: process.env.KLEIN_RUNTIME_ROOT }
                : {})
            }
          }
        : {}),
      userTerminalHome: join(root, 'home'),
      hostKey: {
        ...isolatedHostKey(),
        chooseProjectDirectory: async () => source
      }
    };
    let host: Awaited<ReturnType<typeof startPersonalLocal>> | undefined;
    try {
      host = await startPersonalLocal(config, options);
      const owner = (await host.owners.current())!;
      const actor = {
        tenantId: owner.tenantId,
        subjectId: owner.userId,
        subjectKind: 'user' as const
      };
      const api = async () => {
        const boot = await host!.owners.bootstrap({ ip: '127.0.0.1', userAgent: 'test-klein' });
        const headers = {
          host: '127.0.0.1',
          origin: 'http://127.0.0.1',
          cookie: `isolated_klein=${boot.token}`
        };
        return {
          headers,
          request: async (url: string, payload?: object) =>
            host!.app.inject({
              url,
              headers,
              ...(payload ? { method: 'POST', payload } : { method: 'GET' })
            })
        };
      };
      const { headers, request } = await api();
      expect((await request('/api/v1/applications')).statusCode).toBe(404);
      const packages = (await request('/api/v1/standard-plugins/packages')).json().packages;
      expect(packages.filter((row: { hostKey?: string }) => row.hostKey === 'klein')).toMatchObject(
        [{ name: { 'zh-CN': 'Klein', en: 'Klein' } }]
      );
      const binding = await hostPluginBinding(host, 'klein');
      const find = async () =>
        (await request('/api/v1/session-plugins'))
          .json()
          .items.find((row: { packageKey: string }) => row.packageKey === 'klein');
      const sessionPlugin = await find();
      expect(sessionPlugin.name).toBe('Klein');
      const selection = sessionPlugin.selection;
      expect(selection.operations.sort()).toEqual([...applicationDomains.klein].sort());
      const compose = () =>
        request('/api/v1/session-plugins/compose', {
          plugins: [{ ...selection, operations: ['klein.compile'] }]
        });
      expect((await compose()).statusCode).toBe(200);
      const chosen = await request('/api/v1/projects/local-folder/choose', {});
      expect(chosen.statusCode, chosen.body).toBe(200);
      const created = await request('/api/v1/projects/local-folder/create', {
        name: 'Plane source',
        selectionToken: chosen.json().selection.token,
        commandKey: 'project'
      });
      expect(created.statusCode, created.body).toBe(200);
      const projectId = created.json().project.id;
      let sessionId = '';
      expect(
        await invokeNativePeerTool(
          {
            runtime: host,
            projectId,
            headers,
            installationId: binding.installationId,
            plugins: [{ ...selection, operations: ['klein.inspect'] }]
          },
          'klein.inspect',
          {},
          (_runId, id) => {
            sessionId = id;
          }
        )
      ).toMatchObject({
        projectId,
        name: projectName,
        status: 'source_accessible',
        next: 'klein.compile'
      });
      if (compilerRoot && !actualSource) {
        // A project with no supported GET contracts must let the native Run settle normally.
        await writeFile(join(source, 'index.html'), '<form><button>Search</button></form>');
        const empty = await invokeNativePeerTool(
          {
            runtime: host,
            headers,
            sessionId,
            installationId: binding.installationId,
            plugins: [{ ...selection, operations: ['klein.compile'] }]
          },
          'klein.compile',
          { mode: 'api' }
        );
        expect(empty).toMatchObject({ status: 'no_supported_operations', mode: 'api' });
        expect(empty).not.toHaveProperty('compiledPluginId');
      }
      const lifetime = host.runtime.context.klein.signal;
      const permissions = (
        await request(`/api/v1/plugins/installations/${binding.installationId}/permissions`)
      ).json();
      expect(permissions.capabilities.map((row: { id: string }) => row.id).sort()).toEqual(
        [...applicationDomains.klein].sort()
      );
      const resource = await request('/api/v1/interactions/resources', {
        kind: 'browser',
        sessionId,
        url: `http://127.0.0.1:${fixturePort}/`
      });
      expect(resource.statusCode, resource.body).toBe(201);
      const resourceId = resource.json().resourceId;
      const compiled = actualSource
        ? await (async () => {
            const generated = (await invokeNativePeerTool(
              {
                runtime: host!,
                headers,
                sessionId,
                installationId: binding.installationId,
                plugins: [{ ...selection, operations: ['klein.compile'] }]
              },
              'klein.compile',
              {
                paths: [
                  '/api/users/me/workspaces/',
                  '/api/workspaces/{path_0}/projects/',
                  '/api/workspaces/{path_0}/projects/{path_1}/'
                ],
                version: '0.2.0'
              }
            )) as {
              compiledPluginId: string;
              artifactDigest: string;
              packageKey: string;
              pluginDirectory: string;
            };
            expect(generated.packageKey).toBe('plane');
            const directory = join(
              host!.layout.root,
              'application-engine-evidence',
              binding.installationId,
              'compiled',
              generated.compiledPluginId
            );
            expect(generated.pluginDirectory).toBe(directory);
            const destination = process.env.KLEIN_EXPORT_DIRECTORY;
            if (destination)
              await cp(directory, destination, {
                recursive: true,
                force: false,
                errorOnExist: true
              });
            const { packageFiles } = await import(
              new URL(
                '../packages/plugins/bundles/klein/compiler/compile-plugin.mjs',
                import.meta.url
              ).href
            );
            const catalog = JSON.parse(
              await readFile(join(directory, 'contracts/catalog.json'), 'utf8')
            );
            const byPath = (path: string) =>
              catalog.tools.find((t: { request: { path: string } }) => t.request.path === path)
                .name as string;
            return {
              compiledPluginId: generated.compiledPluginId,
              digest: generated.artifactDigest,
              files: await packageFiles(directory),
              tools: [
                byPath('/api/users/me/workspaces/'),
                byPath('/api/workspaces/{path_0}/projects/'),
                byPath('/api/workspaces/{path_0}/projects/{path_1}/')
              ]
            };
          })()
        : await stagePlane(host.layout.root, binding.installationId, projectId, source);
      const [workspaces, projects, projectDetail] = compiled.tools as [string, string, string];
      const install = () =>
        invokeNativePeerTool(
          {
            runtime: host!,
            headers,
            sessionId,
            installationId: binding.installationId,
            plugins: [{ ...selection, operations: ['klein.install'] }]
          },
          'klein.install',
          { compiledPluginId: compiled.compiledPluginId, resourceId }
        );
      const installed = await install();
      expect(installed).toMatchObject({
        packageKey: 'plane',
        artifactDigest: compiled.digest,
        state: 'active'
      });
      const planeId = (installed as { installationId: string }).installationId;
      const planePackage = (await request('/api/v1/standard-plugins/packages'))
        .json()
        .packages.find((row: { packageKey: string }) => row.packageKey === 'plane');
      expect(planePackage).toMatchObject({
        generatedBy: 'Klein',
        tags: ['灵玑', 'Klein'],
        name: { 'zh-CN': 'Plane' },
        components: [{ kind: 'bundle-host' }]
      });
      const detail = (await request('/api/v1/standard-plugins/installations/' + planeId)).json();
      expect(detail.revision.originalManifest.keywords).toEqual(['灵玑', 'Klein']);
      await host.pluginPlatform!.service.revoke(
        actor,
        binding.installationId,
        binding.controlVersion,
        'Remove generator'
      );
      expect(lifetime.aborted).toBe(true);
      expect((await compose()).statusCode).toBe(422);
      const planeItem = async (client: typeof request) =>
        (await client('/api/v1/session-plugins'))
          .json()
          .items.find((row: { packageKey: string }) => row.packageKey === 'plane');
      const item = await planeItem(request);
      expect(item.browserStartUrl).toBe(`http://127.0.0.1:${fixturePort}`);
      expect(item.cordisDocument.product.sceneTags).toEqual(['灵玑', 'Klein']);
      const plane = item.selection;
      expect(plane.installationId).toBe(planeId);
      const capability = 'plugin.native-' + planeId;
      const operations = [projects];
      const args = {
        operation: operations[0],
        arguments: { ...(actualSource ? {} : { resourceId }), input: { path_0: 'team one' } }
      };
      expect(
        await invokeNativePeerTool(
          { runtime: host, headers, sessionId, plugins: [{ ...plane, operations }] },
          capability,
          args
        )
      ).toEqual({ data: [project] });
      await host.close();
      const producerDirectory = join(host.layout.root, 'klein');
      await rm(producerDirectory, { recursive: true });
      await rm(join(host.layout.root, 'application-engine-evidence', binding.installationId), {
        recursive: true
      });
      await rm(source, { recursive: true });
      const { chooseProjectDirectory: _picker, ...withoutAuthoring } = options.hostKey;
      host = await startPersonalLocal(config, {
        admissionRuns: true,
        userTerminalHome: options.userTerminalHome,
        hostKey: withoutAuthoring
      });
      const removed = await host.pluginPlatform!.service.inspect(actor, binding.installationId);
      expect(removed.installation.observedState).toBe('tombstoned');
      const restarted = await api();
      const restored = (await planeItem(restarted.request)).selection;
      expect(restored).toMatchObject({
        installationId: planeId,
        operations: expect.arrayContaining(operations)
      });
      const newTab = await restarted.request('/api/v1/interactions/resources', {
        kind: 'browser',
        sessionId,
        url: `http://127.0.0.1:${fixturePort}/`
      });
      expect(newTab.statusCode, newTab.body).toBe(201);
      expect(
        (
          await restarted.request(
            '/api/v1/interactions/' + newTab.json().resourceId + '/resume',
            {}
          )
        ).statusCode
      ).toBe(200);
      expect(
        await invokeNativePeerTool(
          {
            runtime: host,
            headers: restarted.headers,
            sessionId,
            plugins: [{ ...restored, operations: [projectDetail] }]
          },
          capability,
          {
            operation: projectDetail,
            arguments: {
              resourceId: newTab.json().resourceId,
              input: { path_0: 'team one', path_1: project.id }
            }
          }
        )
      ).toEqual({ data: project });
      const snapshot = await host.pluginPlatform!.service.inspect(actor, planeId);
      expect(snapshot.revision.digest).toBe(compiled.digest);
      await host.pluginPlatform!.service.disable(
        actor,
        planeId,
        snapshot.installation.controlVersion
      );
      expect(
        (await restarted.request('/api/v1/session-plugins/compose', { plugins: [restored] }))
          .statusCode
      ).toBe(422);
      const disabled = await host.pluginPlatform!.service.inspect(actor, planeId);
      await host.pluginPlatform!.service.revoke(
        actor,
        planeId,
        disabled.installation.controlVersion,
        'Reinstall portable Bundle'
      );
      // Transfer just the package bytes to a second, empty KeeCo installation.
      await host.close();
      host = undefined;
      const target = join(root, 'receiver');
      const liveSite = process.env.KLEIN_PLANE_STATE
        ? JSON.parse(await readFile(process.env.KLEIN_PLANE_STATE, 'utf8'))
        : undefined;
      const targetPort = liveSite?.ports.proxy ?? fixturePort;
      const targetOrigin = 'http://127.0.0.1:' + targetPort;
      host = await startPersonalLocal(
        configSchema.parse({
          ...config,
          personal: { dataRoot: join(target, 'data') },
          artifacts: { directory: join(target, 'attachments') },
          browserUse: {
            launchRoot: join(target, 'browser'),
            headless: true,
            devServices: [{ host: '127.0.0.1', port: targetPort, label: 'isolated Plane' }]
          }
        }),
        { admissionRuns: true, userTerminalHome: join(target, 'home'), hostKey: isolatedHostKey() }
      );
      const receiver = await api();
      const recipient = (await host.owners.current())!;
      expect(recipient.userId).not.toBe(actor.subjectId);
      expect(await planeItem(receiver.request)).toBeUndefined();
      const imported = await receiver.request('/api/v1/standard-plugins/imports', {
        format: 'bundle',
        files: compiled.files,
        idempotencyKey: 'manual-import'
      });
      expect(imported.statusCode, imported.body).toBe(200);
      const revision = imported.json().revision;
      expect(revision.digest).toBe(compiled.digest);
      const installAgain = await receiver.request('/api/v1/standard-plugins/installations', {
        packageId: revision.packageId,
        scopeKind: 'user',
        scopeId: recipient.userId,
        idempotencyKey: 'manual-install'
      });
      expect(installAgain.statusCode, installAgain.body).toBe(200);
      const fresh = installAgain.json();
      expect(fresh.id).not.toBe(planeId);
      const activated = await receiver.request(
        '/api/v1/standard-plugins/installations/' + fresh.id + '/enable',
        {
          expectedControlVersion: fresh.controlVersion,
          approvedDigest: revision.digest
        }
      );
      expect(activated.statusCode, activated.body).toBe(200);
      const manualSelection = (await receiver.request('/api/v1/session-plugins'))
        .json()
        .items.find(
          (row: { selection?: { installationId: string } }) =>
            row.selection?.installationId === fresh.id
        ).selection;
      const createdSession = await receiver.request('/api/v1/sessions', {
        commandKey: 'portable-read',
        title: 'Plane'
      });
      expect(createdSession.statusCode, createdSession.body).toBe(201);
      const receivingSession = createdSession.json().sessionId;
      const tab = await receiver.request('/api/v1/interactions/resources', {
        kind: 'browser',
        sessionId: receivingSession,
        url: targetOrigin + '/'
      });
      expect(tab.statusCode, tab.body).toBe(201);
      const receivingResource = tab.json().resourceId;
      if (liveSite) {
        const browser = host.runtime.context.browserUse.plugin;
        const admitted = await browser.service.applicationResourceAdmission({
          subjectId: recipient.ownerId,
          resourceId: receivingResource,
          readOnly: true
        });
        await browser.provider.borrowApplicationPage(
          admitted.binding,
          admitted.assertCurrent,
          async (leased) => {
            const client = (leased as Page).context().request;
            const csrf = await (await client.get(targetOrigin + '/auth/get-csrf-token/')).json();
            const login = await client.post(targetOrigin + '/auth/sign-in/', {
              form: {
                email: liveSite.email,
                password: liveSite.password,
                csrfmiddlewaretoken: csrf.csrf_token
              },
              headers: { Origin: targetOrigin, Referer: targetOrigin + '/' },
              maxRedirects: 0
            });
            expect(login.status()).toBe(302);
          }
        );
      }
      const slug = liveSite?.workspaceSlug ?? 'team one';
      const expectedProject = liveSite
        ? {
            id: liveSite.projectId,
            ...(liveSite.projectName ? { name: liveSite.projectName } : {})
          }
        : project;
      const read = (operation: string, input: object, selectWebsite = true) =>
        invokeNativePeerTool(
          {
            runtime: host!,
            headers: receiver.headers,
            sessionId: receivingSession,
            plugins: [{ ...manualSelection, operations: [operation] }]
          },
          'plugin.native-' + fresh.id,
          {
            operation,
            arguments: {
              ...(selectWebsite ? { resourceId: receivingResource } : {}),
              ...(actualSource && !Object.keys(input).length ? {} : { input })
            }
          }
        );
      if (actualSource) await expect(read(workspaces, {}, false)).rejects.toThrow(/目标网站标签/);
      expect(
        (await receiver.request('/api/v1/interactions/' + receivingResource + '/resume', {}))
          .statusCode
      ).toBe(200);
      expect(await read(workspaces, {})).toMatchObject({ data: [{ slug }] });
      expect(await read(projects, { path_0: slug })).toMatchObject({
        data: liveSite
          ? expect.arrayContaining([expect.objectContaining(expectedProject)])
          : [expectedProject]
      });
      expect(await read(projectDetail, { path_0: slug, path_1: expectedProject.id })).toMatchObject(
        { data: expectedProject }
      );
      const evidence = process.env.KLEIN_PLANE_HANDOFF_EVIDENCE;
      if (evidence) {
        const stateFile = process.env.KLEIN_PLANE_STATE;
        const runtimeRoot = process.env.KLEIN_RUNTIME_ROOT;
        if (!actualSource || !stateFile || !runtimeRoot)
          throw Error(
            'Set the isolated Plane source, state and pinned Runtime for handoff verification.'
          );
        const { verifyPlaneHandoff } = await import('../scripts/acceptance/klein-plane-handoff.js');
        const created = await verifyPlaneHandoff({
          host,
          headers: receiver.headers,
          sessionId: receivingSession,
          resourceId: receivingResource,
          evidence,
          stateFile,
          runtimeRoot
        });
        const result = await read(projectDetail, { path_0: slug, path_1: created.projectId });
        const expected = {
          id: created.projectId,
          identifier: created.identifier,
          name: 'Handoff ' + created.identifier
        };
        expect(result).toMatchObject({ data: expected });
        const { session } = (await receiver.request('/api/v1/sessions/' + receivingSession)).json();
        const capability = 'plugin.native-' + fresh.id;
        const receipts = await host.runs!.store.listNativeToolResults!(session.mainRunId, [
          capability
        ]);
        expect(receipts).toHaveLength(1);
        expect(receipts[0]).toMatchObject({
          tool: capability,
          arguments: {
            operation: projectDetail,
            arguments: {
              resourceId: receivingResource,
              input: { path_0: slug, path_1: created.projectId }
            }
          },
          value: { data: expected }
        });
        await writeFile(
          join(evidence, 'installed-readback.json'),
          JSON.stringify(
            {
              sessionId: receivingSession,
              resourceId: receivingResource,
              runId: session.mainRunId,
              callId: receipts[0]!.callId,
              installationId: fresh.id,
              packageDigest: revision.digest,
              operation: projectDetail,
              project: expected
            },
            null,
            2
          ),
          { mode: 0o600 }
        );
      }
      await expect(
        readFile(join(host.layout.root, 'klein/toolchain/compiler/.git/HEAD'))
      ).rejects.toMatchObject({ code: 'ENOENT' });
    } finally {
      await host?.close();
      site.closeAllConnections();
      await new Promise<void>((resolve) => site.close(() => resolve()));
      await rm(root, { recursive: true, force: true });
    }
  }, 240000);
});
