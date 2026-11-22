import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { decodePluginFiles } from '@keeco/plugins/composition/plugin-upload';

// The migration starts from an already collected skill on disk. No upstream generator or model is mocked.
export async function archivedSkillFiles(evidenceDirectory: string, origin: string) {
  await mkdir(evidenceDirectory, { recursive: true });
  await writeFile(join(evidenceDirectory, 'LICENSE'), 'Isolated test source.');
  const { openState } = await import(
    new URL('../../packages/plugins/src/modules/appweave/engine/state.mjs', import.meta.url).href
  );
  const store = await openState(evidenceDirectory);
  try {
    const task = store.create('skills', 'sample-site-task');
    const skillId = 'sample-site';
    const source = join(store.directory(task.id), 'workspace/outputs/05-skills', skillId);
    await mkdir(join(source, 'src'), { recursive: true });
    await writeFile(
      join(source, 'skill.json'),
      JSON.stringify({
        id: skillId,
        version: '1.0.0',
        site: { name: 'Sample site', baseUrl: origin },
        operations: [{ id: 'query', effect: 'read', inputSchema: { type: 'object' } }]
      })
    );
    await writeFile(join(source, 'SKILL.md'), 'Read sample site.');
    await writeFile(
      join(source, 'src/index.ts'),
      `export const operations = {query: async (_, ctx) => ({
      runId:ctx.runId,operationId:'query',status:'success',complete:true,data: await (await fetch(ctx.site.baseUrl + '/info')).json()
    })};`
    );
    store.update(task.id, 'done', { skills: [skillId], summary: 'Sample collected output.' });
    const { exportSkill } = await import(
      new URL('../../packages/plugins/src/modules/appweave/engine/export.mjs', import.meta.url).href
    );
    const exported = await exportSkill(store, store.get(task.id), skillId, {
      root: evidenceDirectory,
      commit: 'isolated-fixture'
    });
    return decodePluginFiles(exported.package.files);
  } finally {
    store.close();
  }
}
