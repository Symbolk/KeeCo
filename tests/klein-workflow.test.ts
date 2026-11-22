import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { newEntityId } from '@keeco/ids';
import { readHostBundle } from '@keeco/plugins/composition';
import { checkWorkflowBundle, workflowTrust } from '@keeco/plugins/klein/host/workflow';

it('ships the unified workflow inventory and rejects a retired or incomplete candidate offline', async () => {
  const producer = await readHostBundle('klein');
  const trust = workflowTrust(producer);
  const asset = (path: string) =>
    JSON.parse(Buffer.from(producer.supply.files.find((f) => f.path === path)!.content).toString());
  expect(asset('compiler/upstream.lock.json').repository).toBe(
    'https://github.com/TongmingLAIC/MCPWorkflow'
  );
  expect(asset('contracts/catalog.json').tools.map((t: { name: string }) => t.name)).toEqual([
    'klein.inspect',
    'klein.observe',
    'klein.compile',
    'klein.install'
  ]);
  expect(() =>
    checkWorkflowBundle(
      [{ path: 'provenance.json', bytes: Buffer.from('{"schema":"keeco.plane-handoff/1"}') }],
      trust
    )
  ).toThrow('klein_workflow_assets_changed');
});

const upstream = process.env.KLEIN_WORKFLOW_ROOT;
it.skipIf(!upstream)(
  'binds a request for more evidence to the current model adaptation',
  async () => {
    const { compileWorkflow } = await import(
      new URL('../packages/plugins/src/modules/klein/compiler/workflow.mjs', import.meta.url).href
    );
    const root = await mkdtemp(join(tmpdir(), 'klein-adaptation-'));
    try {
      const source = join(upstream!, 'examples/gitea');
      const load = async (name: string) => JSON.parse(await readFile(join(source, name), 'utf8'));
      const args = {
        workflow: await load('workflow.json'),
        catalog: await load('catalog.json'),
        evidence: await load('evidence/evidence.json')
      };
      const details = { reason: 'Readback response shape is missing.' };
      const request = (id: string, revision: number, native = false) =>
        compileWorkflow({
          source,
          root: upstream,
          output: join(root, 'plugin'),
          args,
          attempt: { id, directory: join(root, id) },
          assertCurrent: async () => {},
          host: {
            async call(tool: string, { messages }: { messages: { content: string }[] }) {
              expect(tool).toBe('model.chat');
              const context = JSON.parse(messages[1]!.content);
              expect(context).toMatchObject({ run_id: id, plan: args.workflow });
              const envelope = {
                run_id: context.run_id,
                context_revision: revision,
                resume_revision: 0,
                tool: 'needs_evidence'
              };
              if (native)
                return {
                  content: 'I need a readback response to continue.',
                  tool_calls: [
                    {
                      function: {
                        name: 'needs_evidence',
                        arguments: JSON.stringify({
                          run_id: id,
                          resume_revision: 0,
                          context_revision: revision,
                          ...details
                        })
                      }
                    }
                  ]
                };
              return {
                content: JSON.stringify({
                  ...envelope,
                  arguments_json: JSON.stringify(details)
                })
              };
            }
          }
        });
      const id = newEntityId();
      expect(await request(id, 0)).toEqual({ status: 'needs_evidence', details, adaptationId: id });
      const nativeId = newEntityId();
      expect(await request(nativeId, 0, true)).toEqual({
        status: 'needs_evidence',
        details,
        adaptationId: nativeId
      });
      await expect(request(newEntityId(), 1)).rejects.toThrow('different revision');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }
);

it.skipIf(!upstream).each(['docmost', 'gitea', 'plane'])(
  'replays the %s proposal and builds the same graph revision as upstream',
  async (site) => {
    const { compileWorkflow } = await import(
      new URL('../packages/plugins/src/modules/klein/compiler/workflow.mjs', import.meta.url).href
    );
    const root = await mkdtemp(join(tmpdir(), 'klein-replay-'));
    try {
      const source = join(upstream!, 'examples', site);
      const expected = JSON.parse(await readFile(join(source, 'package/bundle.json'), 'utf8'));
      const trust = workflowTrust(await readHostBundle('klein'));
      const result = await compileWorkflow({
        source,
        root: upstream,
        output: join(root, 'plugin'),
        profile: { key: site, name: site, version: '1.0.0' },
        args: {},
        assertCurrent: async () => {},
        host: {
          async call(
            name: string,
            { files }: { files: { path: string; contentBase64: string }[] }
          ) {
            expect(name).toBe('plugins.validate');
            const assets = files.map((f) => ({
              path: f.path,
              bytes: Buffer.from(f.contentBase64, 'base64')
            }));
            expect(checkWorkflowBundle(assets, trust).graph).toEqual(expected);
            expect(() =>
              checkWorkflowBundle(
                assets.map((f) =>
                  f.path === 'runtime/engine.mjs' ? { ...f, bytes: Buffer.from('changed') } : f
                ),
                trust
              )
            ).toThrow('klein_workflow_code_changed');
            return { packageKey: site };
          }
        }
      });
      expect(result.bundleRevision).toBe(expected.revision);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }
);
