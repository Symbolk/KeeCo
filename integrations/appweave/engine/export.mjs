import { runtimeTools } from '../runtime/contract.mjs';
import { Buffer } from 'node:buffer';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { stringify } from 'yaml';
import { parseAppPackage } from '@keeco/app-store';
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
  for (const path of [
    'engine/server.mjs',
    'engine/tools.mjs',
    'runtime/contract.mjs',
    'runtime/host-adapter.mjs',
    'runtime/worker.mjs'
  ])
    files.push({ path, bytes: await readFile(new URL('../' + path, import.meta.url)) });
  files.push({ path: 'runtime/skill.json', bytes: Buffer.from(JSON.stringify(manifest)) });
  const definition = {
    schemaVersion: 1,
    key: `appweave.${skillId}`,
    version: manifest.version,
    kind: 'external',
    meta: {
      name: manifest.site.name || skillId,
      summary: '织语生成的业务技能；在授权网站标签中通过隔离运行环境执行。',
      publisher: { name: '灵玑•织语' },
      tags: ['织语生成'],
      categories: ['development']
    },
    components: [
      { key: 'guide', driver: 'skill', entry: `skills/${skillId}/SKILL.md` },
      { key: 'engine', driver: 'mcp', connection: 'runtime' }
    ],
    capabilities: [
      {
        key: 'operations',
        kind: 'discovery',
        component: 'engine',
        exports: { mode: 'allowlist', names: tools.map((t) => t.name) }
      },
      {
        key: 'instruction',
        kind: 'instruction',
        title: '业务技能指引',
        description: '加载织语生成的业务操作说明和证据引用。',
        implementation: { component: 'guide', export: 'instruction' },
        permissionKeys: []
      }
    ],
    entrypoints: [
      {
        key: 'use',
        action: 'use-in-session',
        title: '使用业务技能',
        capabilityKeys: ['instruction', 'operations']
      }
    ],
    requirements: {
      hosts: ['desktop'],
      connections: [
        {
          key: 'runtime',
          adapter: 'mcp',
          required: true,
          configurationSchema: { type: 'object', additionalProperties: false }
        }
      ],
      configurationSchema: { type: 'object', additionalProperties: false }
    },
    permissions: [],
    dependencies: []
  };
  if (runtimeLimitation) {
    definition.meta.summary = '织语生成的业务技能与原始代码；当前执行契约需要适配。';
    definition.components = definition.components.filter(
      (component) => component.driver === 'skill'
    );
    definition.capabilities = definition.capabilities.filter(
      (capability) => capability.kind === 'instruction'
    );
    definition.entrypoints[0].capabilityKeys = ['instruction'];
    definition.requirements.connections = [];
  }
  files.push({ path: 'app.yaml', bytes: Buffer.from(stringify(definition)) });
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
  const parsed = parseAppPackage(files);
  const upload = {
    files: files.map((f) => ({ path: f.path, base64: Buffer.from(f.bytes).toString('base64') }))
  };
  await jsonFile(join(store.directory(task.id), 'exports', `${skillId}.json`), upload);
  return {
    package: upload,
    artifactDigest: parsed.artifactDigest,
    executable: runtimeLimitation === null,
    runtimeLimitation,
    validation: 'structure_and_provenance_only',
    nextAction: runtimeLimitation
      ? '完整源码已保留并可导出；根据 runtimeLimitation 修订任务后重新收卷，再安装执行。'
      : '调用 skills.install 安装，选择生成应用并授权当前会话的网站标签后执行；结构校验不代表业务验收通过。'
  };
}
