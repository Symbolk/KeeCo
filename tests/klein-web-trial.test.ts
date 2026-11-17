import type { Observation } from '@keeco/interaction-contracts';
import type { SessionPluginSelection } from '@keeco/contracts';
import { configSchema } from '@keeco/config';
import { createServer } from 'node:http';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { expect, it } from 'vitest';
import { startPersonalLocal } from '../apps/api/src/local-entry.js';
import { isolatedHostKey } from './helpers/isolated-host-key.js';
import { hostPluginBinding } from './helpers/host-plugin.js';
import { invokeNativePeerTool } from './helpers/native-peer-tool.js';

const { KLEIN_WEB_COMPILER_ROOT: webCompilerRoot, KLEIN_RUNTIME_ROOT: runtimeRoot } = process.env;
// The suite uses explicit pinned checkouts. The native-peer fixture drives real Session
// admissions, compilation, Chromium operations and installation without a model account.
it.skipIf(!webCompilerRoot || !runtimeRoot)(
  'recompiles missing page controls, trials the same search and installs the passing candidate for a new Session',
  async () => {
    const root = await mkdtemp(join(tmpdir(), 'klein-web-trial-'));
    const source = join(root, 'directory');
    const html = `<title>Contact directory</title><form><input placeholder="Name">
    <button type="button" onclick="searchDirectory()">Search</button></form>
    <button type="button" onclick="showPartners()">Partner contacts</button>
    <table><thead><tr><th>Contact</th></tr></thead><tbody><tr><td>All contacts</td></tr></tbody></table>
    <script>
    let directory = 'team';
    function showPartners() {
      directory = 'partners';
      document.querySelector('th').textContent = 'Partner';
      document.querySelector('input').value = '';
      return searchDirectory();
    }
    async function searchDirectory() {
      const query = document.querySelector('input').value;
      const response = await fetch('/contacts?' + new URLSearchParams({name: query, directory}));
      const rows = (await response.json()).map(name => {
        const row = document.createElement('tr'); row.insertCell().textContent = name; return row;
      });
      document.querySelector('tbody').replaceChildren(...rows);
    }</script>`;
    const searches: string[] = [];
    const makeSite = () =>
      createServer((req, res) => {
        const url = new URL(req.url!, 'http://localhost');
        if (url.pathname === '/contacts') {
          searches.push(url.searchParams.get('name') ?? '');
          res.writeHead(200, { 'content-type': 'application/json' });
          const contacts =
            url.searchParams.get('directory') === 'partners'
              ? ['Alicia Chen', 'Dana Kim']
              : ['Alice Tan', 'Bao Wu'];
          res.end(
            JSON.stringify(
              contacts.filter((name) => name.includes(url.searchParams.get('name') ?? ''))
            )
          );
        } else {
          res.writeHead(200, { 'content-type': 'text/html' });
          res.end(html);
        }
      });
    const site = makeSite();
    const secondSite = makeSite();
    let host: Awaited<ReturnType<typeof startPersonalLocal>> | undefined;
    try {
      await mkdir(join(source, 'accounts'), { recursive: true });
      await mkdir(join(source, 'contacts'));
      await writeFile(
        join(source, 'accounts/index.html'),
        '<form><input placeholder="Email"><button>Search</button></form>'
      );
      await writeFile(join(source, 'contacts/index.html'), html);
      await new Promise<void>((done) => site.listen(0, '127.0.0.1', done));
      await new Promise<void>((done) => secondSite.listen(0, '127.0.0.1', done));
      const secondPort = (secondSite.address() as { port: number }).port;
      const port = (site.address() as { port: number }).port;
      const url = `http://127.0.0.1:${port}/`;
      const runtime = await startPersonalLocal(
        configSchema.parse({
          personal: { dataRoot: join(root, 'data') },
          artifacts: { directory: join(root, 'attachments') },
          identity: {
            mode: 'local-default',
            localOrigin: 'http://127.0.0.1',
            cookieName: 'klein_trial'
          },
          browserUse: {
            launchRoot: join(root, 'browser'),
            headless: true,
            devServices: [port, secondPort].map((port) => ({
              host: '127.0.0.1',
              port,
              label: 'Test directory'
            }))
          },
          logging: { level: 'error' }
        }),
        {
          admissionRuns: true,
          userTerminalHome: join(root, 'home'),
          hostKey: { ...isolatedHostKey(), chooseProjectDirectory: async () => source },
          kleinToolchain: {
            compilerRoot: join(root, 'unused-api-compiler'),
            webCompilerRoot: webCompilerRoot!,
            runtimeRoot: runtimeRoot!,
            ...(process.env.KLEIN_PYTHON ? { python: process.env.KLEIN_PYTHON } : {})
          }
        }
      );
      host = runtime;
      const boot = await host.owners.bootstrap({ ip: '127.0.0.1', userAgent: 'klein-trial-test' });
      const headers = {
        host: '127.0.0.1',
        origin: 'http://127.0.0.1',
        cookie: 'klein_trial=' + boot.token
      };
      const api = async (url: string, payload?: object) => {
        const response = await runtime.app.inject({
          url,
          headers,
          ...(payload ? { method: 'POST', payload } : {})
        });
        expect(response.statusCode, response.body).toBeLessThan(300);
        return response.json();
      };
      const plugin = async (
        key: string
      ): Promise<{ selection: SessionPluginSelection; browserStartUrl?: string }> =>
        (await api('/api/v1/session-plugins')).items.find(
          (item: { packageKey: string }) => item.packageKey === key
        );
      const chosen = await api('/api/v1/projects/local-folder/choose', {});
      const { project } = await api('/api/v1/projects/local-folder/create', {
        name: 'Contact directory',
        selectionToken: chosen.selection.token,
        commandKey: 'source'
      });
      const { selection: author } = await plugin('klein');
      const { installationId } = await hostPluginBinding(runtime, 'klein');
      let sessionId: string | undefined;
      const invoke = (name: string, args: object) =>
        invokeNativePeerTool(
          {
            runtime,
            headers,
            ...(sessionId ? { sessionId } : { projectId: project.id }),
            installationId,
            plugins: [{ ...author, operations: [name] }]
          },
          name,
          args,
          (_runId, id) => {
            sessionId = id;
          }
        );
      const compile = async (sourceRoots: string[]) =>
        (await invoke('klein.compile', {
          mode: 'web',
          packageKey: 'contact-directory',
          sourceRoots
        })) as { compiledPluginId: string; artifactDigest: string; next: string };
      const incomplete = await compile(['accounts']);
      expect(incomplete.next).toBe('klein.trial');
      const { resourceId } = await api('/api/v1/interactions/resources', {
        kind: 'browser',
        sessionId,
        url
      });
      const args = { field: 'Name', button: 'Search', value: 'Ali' };
      const search = (compiledPluginId: string) =>
        invoke('klein.trial', {
          compiledPluginId,
          resourceId,
          action: 'web_search',
          arguments: args,
          expect: { header: 'Contact', rowCell: 'Alice Tan' }
        });
      expect(await search(incomplete.compiledPluginId)).toMatchObject({
        status: 'needs_input',
        reason: 'resource_busy',
        artifactDigest: incomplete.artifactDigest
      });
      expect(await api('/api/v1/interactions/' + resourceId + '/resume', {})).toMatchObject({
        controlMode: 'agent'
      });
      expect(await search(incomplete.compiledPluginId)).toMatchObject({
        compiledPluginId: incomplete.compiledPluginId,
        artifactDigest: incomplete.artifactDigest,
        resourceId,
        status: 'needs_input',
        checks: [
          { header: 'Contact', matched: true },
          { rowCell: 'Alice Tan', matched: false }
        ],
        observation: {
          fields: ['Name'],
          buttons: ['Search'],
          message: '未找到已编译的查询控件。',
          rows: []
        }
      });
      expect(searches).toEqual([]);
      expect(await invoke('klein.inspect', { mode: 'web', discover: true })).toMatchObject({
        sourceEvidence: {
          items: expect.arrayContaining([
            expect.objectContaining({ path: 'contacts/index.html', label: 'Name' })
          ])
        }
      });
      const candidate = await compile(['accounts', 'contacts']);
      expect(candidate.compiledPluginId).not.toBe(incomplete.compiledPluginId);
      expect(candidate.artifactDigest).not.toBe(incomplete.artifactDigest);
      expect(await search(candidate.compiledPluginId)).toMatchObject({
        compiledPluginId: candidate.compiledPluginId,
        artifactDigest: candidate.artifactDigest,
        resourceId,
        status: 'passed',
        checks: [
          { header: 'Contact', matched: true },
          { rowCell: 'Alice Tan', matched: true }
        ],
        observation: { rows: [['Alice Tan']] }
      });
      expect(searches).toEqual(['Ali']);
      expect(
        await invoke('klein.install', { compiledPluginId: candidate.compiledPluginId })
      ).toMatchObject({
        packageKey: 'contact-directory',
        state: 'active',
        artifactDigest: candidate.artifactDigest
      });
      const { selection: directory, browserStartUrl } = await plugin('contact-directory');
      if (!('installationId' in directory)) throw Error('Expected a generated plugin installation');
      expect(browserStartUrl).toBe(new URL(url).origin);
      const consumer = await api('/api/v1/sessions', {
        commandKey: 'consumer',
        title: 'Find a contact'
      });
      expect(consumer.sessionId).not.toBe(sessionId);
      const useWebsite = (operation: string, input: Record<string, unknown>) =>
        invokeNativePeerTool(
          {
            runtime,
            headers,
            sessionId: consumer.sessionId,
            plugins: [{ ...directory, operations: [operation] }]
          },
          'plugin.native-' + directory.installationId,
          { operation, arguments: input }
        );
      const unrelated = await api('/api/v1/interactions/resources', {
        kind: 'browser',
        sessionId: consumer.sessionId,
        url: `http://127.0.0.1:${secondPort}/`
      });
      await expect(useWebsite('web_search', args)).rejects.toThrow(/目标网站标签/);
      const target = await api('/api/v1/interactions/resources', {
        kind: 'browser',
        sessionId: consumer.sessionId,
        url: browserStartUrl
      });
      await expect(
        useWebsite('web_search', { ...args, resourceId: unrelated.resourceId })
      ).rejects.toThrow(/目标网站标签/);
      await expect(useWebsite('web_search', args)).rejects.toThrow(/人工接管中.*交还/);
      expect(await useWebsite('web_inspect', {})).toMatchObject({
        headers: ['Contact'],
        rows: [['All contacts']]
      });
      expect(await api('/api/v1/interactions/' + target.resourceId + '/resume', {})).toMatchObject({
        controlMode: 'agent'
      });
      expect(await useWebsite('web_search', args)).toMatchObject({
        headers: ['Contact'],
        rows: [['Alice Tan']]
      });
      expect(searches).toEqual(['Ali', 'Ali']);
      const route = '/api/v1/interactions/' + target.resourceId;
      expect(await api(route + '/takeover', {})).toMatchObject({ controlMode: 'human' });
      const { controllerToken } = await api(route + '/controller-token', {});
      const observed: Observation = await api(route + '/observe?modes=dom');
      const controls = observed.parts.flatMap((part) => (part.mode === 'dom' ? part.nodes : []));
      const partners = controls.filter(
        (node) => node.role === 'button' && node.name === 'Partner contacts' && node.actionable
      );
      expect(partners).toHaveLength(1);
      expect(
        await api(route + '/action', {
          controllerToken,
          action: {
            kind: 'activate',
            target: {
              observationId: observed.observationId,
              revision: observed.revision,
              targetRef: partners[0]!.ref
            }
          }
        })
      ).toMatchObject({ receipt: { execution: 'completed' } });
      expect(await api(route + '/resume', {})).toMatchObject({
        controlMode: 'agent',
        observationId: expect.any(String)
      });
      expect(await useWebsite('web_inspect', {})).toMatchObject({
        headers: ['Partner'],
        rows: [['Alicia Chen'], ['Dana Kim']]
      });
      expect(await useWebsite('web_search', args)).toMatchObject({
        headers: ['Partner'],
        rows: [['Alicia Chen']]
      });
      expect(searches).toEqual(['Ali', 'Ali', '', 'Ali']);
      await api('/api/v1/interactions/' + unrelated.resourceId + '/stop', {
        reason: 'test_complete'
      });
      const second = await api('/api/v1/interactions/resources', {
        kind: 'browser',
        sessionId,
        url: `http://127.0.0.1:${secondPort}/`
      });
      expect(
        await invoke('klein.trial', {
          compiledPluginId: candidate.compiledPluginId,
          resourceId: second.resourceId,
          action: 'web_inspect',
          expect: { header: 'Contact' }
        })
      ).toMatchObject({ status: 'passed' });
      expect(
        await invoke('klein.install', { compiledPluginId: candidate.compiledPluginId })
      ).toMatchObject({
        state: 'needs_input',
        reason: 'multiple_trial_origins'
      });
      expect(
        await invoke('klein.install', { compiledPluginId: candidate.compiledPluginId, resourceId })
      ).toMatchObject({
        state: 'active',
        artifactDigest: candidate.artifactDigest
      });
    } finally {
      await host?.close();
      for (const server of [site, secondSite]) {
        server.closeAllConnections();
        await new Promise<void>((done) => server.close(() => done()));
      }
      await rm(root, { recursive: true, force: true });
    }
  },
  240000
);
