import { hostPluginBinding } from './helpers/host-plugin.js';
import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtemp, mkdir, realpath, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { promisify } from 'node:util';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { configSchema } from '@keeco/config';
import { newEntityId } from '@keeco/ids';
import { startPersonalLocal, type PersonalLocalRuntime } from '../apps/api/src/local-entry.js';
import { projectWorkspaceLabel } from '../packages/execution-plane/src/project-sandbox.js';

const exec = promisify(execFile);
// Real host, application policy, SQLite and Docker. No model is invoked.
describe.runIf(process.env.KEECO_TEST_PROJECT_RUNTIME === '1')(
  'project execution application permissions in real Docker',
  () => {
    let root: string, repository: string, projectId: string;
    let host: PersonalLocalRuntime;
    let headers: Record<string, string>;
    let actor: { tenantId: string; userId: string };
    let stop: AbortController;
    const request = (url: string, payload?: object) =>
      host.app.inject({ url, headers, ...(payload ? { method: 'POST' as const, payload } : {}) });
    const mode = async (value: 'allow' | 'deny', capability = 'projects.execute') => {
      const ready = await hostPluginBinding(host, 'projects');
      const path = `/api/v1/plugins/installations/${ready!.installationId}/permissions`;
      const response = await request(path);
      expect(response.statusCode, response.body).toBe(200);
      const permission = response
        .json()
        .capabilities.find((entry: { id: string }) => entry.id === capability);
      expect(permission).toBeDefined();
      const saved = await request(`${path}/mode`, {
        capability: permission.id,
        mode: value,
        revision: permission.settingsRevision,
        definitionDigest: permission.definitionDigest
      });
      expect(saved.statusCode, saved.body).toBe(200);
    };
    const input = (script: string) => ({
      actor,
      projectId,
      sessionId: newEntityId(),
      runId: newEntityId(),
      callId: newEntityId(),
      command: ['node', '-e', script],
      timeoutMs: 15000,
      signal: stop.signal,
      validate: async () => {}
    });
    const recordFor = async (runId: string) => {
      const row = (
        await host.runtime.context.sqliteDatabase.query(
          'SELECT record FROM local_code_executions WHERE run_id=?',
          [runId]
        )
      ).rows[0];
      return row ? (JSON.parse(String(row.record)) as { id: string; status: string }) : null;
    };
    const containers = async (id: string) =>
      (
        await exec(
          'docker',
          [
            'ps',
            '-aq',
            '--filter',
            `label=${projectWorkspaceLabel(join(root, 'data', 'coding-snapshots', `run-${id}`))}`
          ],
          { timeout: 5000 }
        )
      ).stdout.trim();
    beforeEach(async () => {
      root = await realpath(await mkdtemp(join(tmpdir(), 'keeco-project-execution-policy-')));
      repository = join(root, 'repository');
      await mkdir(repository);
      await writeFile(join(repository, 'original.txt'), 'original source');
      const key = randomBytes(32);
      stop = new AbortController();
      host = await startPersonalLocal(
        configSchema.parse({
          identity: {
            mode: 'local-default',
            localOrigin: 'http://127.0.0.1',
            cookieName: 'isolated_project_execution'
          },
          personal: { dataRoot: join(root, 'data') },
          artifacts: { directory: join(root, 'attachments') },
          logging: { level: 'silent' }
        }),
        {
          admissionRuns: true,
          userTerminalHome: join(root, 'home'),
          hostKey: {
            id: 'isolated-project-key',
            state: async () => 'available',
            current: async () => ({ keyId: 'isolated-project-key', key }),
            historical: async () => null,
            close: async () => {},
            chooseProjectDirectory: async () => repository
          }
        }
      );
      const boot = await host.owners.bootstrap({
        ip: '127.0.0.1',
        userAgent: 'isolated-project-execution'
      });
      const owner = (await host.owners.current())!;
      actor = { tenantId: owner.tenantId, userId: owner.userId };
      headers = {
        host: '127.0.0.1',
        origin: 'http://127.0.0.1',
        cookie: `isolated_project_execution=${boot.token}`
      };
      const chosen = await request('/api/v1/projects/local-folder/choose', {});
      expect(chosen.statusCode, chosen.body).toBe(200);
      const created = await request('/api/v1/projects/local-folder/create', {
        name: 'Isolated execution',
        commandKey: 'create-execution-project',
        selectionToken: chosen.json().selection.token
      });
      expect(created.statusCode, created.body).toBe(200);
      projectId = created.json().project.id;
      await mode('allow');
    }, 30000);
    afterEach(async () => {
      stop?.abort();
      vi.restoreAllMocks();
      await host?.close();
      if (root) await rm(root, { recursive: true, force: true });
    });
    it.each(['projects.execute', 'projects.files.read'])(
      'refuses dispatch when %s is revoked during the original dependency preparation',
      async (capability) => {
        const coding = host.runtime.context.localCoding;
        const dependencies = coding.environments!;
        const prepare = dependencies.forCommand.bind(dependencies);
        vi.spyOn(dependencies, 'forCommand').mockImplementationOnce(async (...args) => {
          const result = await prepare(...args);
          await mode('deny', capability);
          return result;
        });
        const command = input("console.log('must not run')");
        const result = await coding.execution.run(command);
        expect(result).toMatchObject({
          status: 'failed',
          result: null,
          error: '此项目权限已关闭。'
        });
        expect(await containers(result.id)).toBe('');
        await mode('allow', capability);
        expect((await coding.execution.run(command)).id).toBe(result.id);
        expect((await recordFor(command.runId))?.status).toBe('failed');
        const fresh = await coding.execution.run(input("console.log('restored')"));
        expect(fresh).toMatchObject({
          status: 'completed',
          result: { exitCode: 0, canceled: false }
        });
        expect(fresh.result!.stdout.text).toContain('restored');
        expect(await containers(fresh.id)).toBe('');
      },
      45000
    );
    it.each(['projects.execute', 'projects.files.read'])(
      'stops a running container after %s revocation and preserves its receipt without replay',
      async (capability) => {
        const execution = host.runtime.context.localCoding.execution;
        const command = input(
          "console.log('permission-test-running'); setInterval(() => {}, 1000)"
        );
        const job = execution.run(command);
        void job.catch(() => {});
        let id: string | undefined;
        await expect
          .poll(
            async () => {
              id = (await recordFor(command.runId))?.id;
              if (!id) return '';
              const container = await containers(id);
              return container
                ? (await exec('docker', ['logs', container], { timeout: 5000 })).stdout
                : '';
            },
            { timeout: 10000, interval: 100 }
          )
          .toContain('permission-test-running');
        await mode('deny', capability);
        const stopped = await job;
        expect(stopped).toMatchObject({
          id,
          status: 'interrupted',
          result: { canceled: true, timedOut: false, exitCode: null }
        });
        expect(await containers(stopped.id)).toBe('');
        expect(await readFile(join(repository, 'original.txt'), 'utf8')).toBe('original source');
        expect(await readdir(join(root, 'data', 'coding-snapshots'))).not.toContain(
          `run-${stopped.id}`
        );
        await mode('allow', capability);
        const replay = await execution.run(command);
        expect(replay).toMatchObject({
          id: stopped.id,
          status: 'interrupted',
          result: { canceled: true }
        });
        expect(await containers(stopped.id)).toBe('');
        const fresh = await execution.run(input("console.log('new authorized command')"));
        expect(fresh).toMatchObject({
          status: 'completed',
          result: { exitCode: 0, canceled: false }
        });
        expect(await containers(fresh.id)).toBe('');
      },
      45000
    );
  }
);
