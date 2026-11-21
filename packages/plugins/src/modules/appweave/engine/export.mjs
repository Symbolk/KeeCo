import { generatedLayout, runtimeTools } from '../runtime/contract.mjs';
import { Buffer } from 'node:buffer';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { toBundlePackageSupply } from '@keeco/imports';
import { inside, inventory, jsonFile } from './state.mjs';

export async function exportSkill(store, task, skillId, upstream) {
  if (task.kind !== 'skills' || task.state !== 'done' || !task.detail.skills.includes(skillId))
    throw Error('appweave_skill_not_collected');
  const source = await inside(store.directory(task.id), `workspace/outputs/05-skills/${skillId}`);
  const files = [];
  for (const file of await inventory(source)) {
    if (file.path === 'manifest.json') continue;
    files.push({
      path: `skills/${skillId}/${file.path}`,
      bytes: await readFile(await inside(source, file.path))
    });
  }
  const manifest = JSON.parse(await readFile(join(source, 'skill.json'), 'utf8'));
  let tools = [],
    runtimeLimitation = null;
  try {
    tools = runtimeTools(manifest);
  } catch (error) {
    runtimeLimitation = String(error.message);
  }
  if (manifest.id !== skillId) throw Error('appweave_generated_identity_invalid');
  files.push({
    path: 'index.mjs',
    bytes: await readFile(new URL('../runtime/plugin.mjs', import.meta.url))
  });
  for (const [path, value] of Object.entries(generatedLayout(manifest, tools)))
    files.push({ path, bytes: Buffer.from(JSON.stringify(value)) });
  files.push({
    path: 'THIRD_PARTY_LICENSES/AppWeave.txt',
    bytes: await readFile(join(upstream.root, 'LICENSE'))
  });
  files.push({
    path: 'provenance.json',
    bytes: Buffer.from(
      JSON.stringify(
        {
          upstreamCommit: upstream.commit,
          taskId: task.id,
          sources: task.source,
          skillId,
          validation: 'structure_and_provenance_only',
          runtimeVerified: false,
          coverage: task.detail.summary,
          files: await inventory(source)
        },
        null,
        2
      )
    )
  });
  const supply = toBundlePackageSupply(files.map(({ path, bytes }) => ({ path, content: bytes })));
  const upload = {
    files: files.map((f) => ({
      path: f.path,
      contentBase64: Buffer.from(f.bytes).toString('base64')
    }))
  };
  await jsonFile(join(store.directory(task.id), 'exports', `${skillId}.json`), upload);
  return {
    package: upload,
    artifactDigest: supply.digest,
    executable: runtimeLimitation === null,
    runtimeLimitation,
    validation: 'structure_and_provenance_only',
    nextAction: runtimeLimitation
      ? '完整源码已保留并可导出；根据 runtimeLimitation 修订任务后重新收卷，再安装执行。'
      : '调用 skills.install 安装，选择生成插件并授权当前会话的网站标签后执行；结构校验不代表业务验收通过。'
  };
}
