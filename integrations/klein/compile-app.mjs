import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import {
  mkdtemp,
  mkdir,
  readFile,
  writeFile,
  copyFile,
  rename,
  rm,
  lstat,
  readdir
} from 'node:fs/promises';
import { resolve, join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { parseArgs } from 'node:util';

const run = promisify(execFile);
const here = dirname(fileURLToPath(import.meta.url));
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
async function revision(root, required = true) {
  try {
    return (await run('git', ['-C', root, 'rev-parse', 'HEAD'])).stdout.trim();
  } catch (error) {
    if (required) throw error;
    return null;
  }
}
export async function compileApplication({
  source,
  compiler,
  runtime,
  python,
  profile,
  output,
  validatePackage,
  signal
}) {
  source = resolve(source);
  compiler = resolve(compiler);
  runtime = resolve(runtime);
  output = resolve(output);
  try {
    await lstat(output);
    throw Error('Output already exists; choose a new version directory');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  const lock = JSON.parse(await readFile(join(here, 'upstream.lock.json'), 'utf8'));
  const commits = {
    source: await revision(source, false),
    compiler: await revision(compiler),
    runtime: await revision(runtime)
  };
  if (commits.compiler !== lock.compiler.commit || commits.runtime !== lock.runtime.commit)
    throw Error('Upstream checkout does not match upstream.lock.json');
  const expectedPatch = await readFile(join(here, 'patches/compiler-service-classes.patch'));
  const actualPatch = (
    await run('git', ['-C', compiler, 'diff', '--no-ext-diff', '--binary', 'HEAD'], {
      maxBuffer: 4 * 1024 * 1024
    })
  ).stdout;
  if (actualPatch !== expectedPatch.toString())
    throw Error('Compiler patch differs from the reviewed compatibility patch');
  if (
    !Array.isArray(profile.sourceRoots) ||
    !profile.sourceRoots.length ||
    profile.sourceRoots.some(
      (p) => typeof p !== 'string' || p.startsWith('/') || p.split('/').includes('..')
    )
  )
    throw Error('Explicit project-relative sourceRoots required');
  for (const path of Object.values(profile.moduleBindings ?? {}))
    if (typeof path !== 'string' || path.startsWith('/') || path.split('/').includes('..'))
      throw Error('Invalid source module binding');
  await mkdir(dirname(output), { recursive: true });
  const staging = await mkdtemp(join(dirname(output), '.klein-compile-'));
  try {
    const extraction = await new Promise((done, fail) => {
      const child = execFile(
        python,
        [join(here, 'engine/extract.py')],
        {
          timeout: 180000,
          signal,
          maxBuffer: 8 * 1024 * 1024,
          env: { PATH: process.env.PATH ?? '', PYTHONDONTWRITEBYTECODE: '1' }
        },
        (error, stdout) => {
          if (error) return fail(error);
          try {
            done(JSON.parse(stdout));
          } catch (cause) {
            fail(cause);
          }
        }
      );
      child.stdin.end(
        JSON.stringify({ source, compiler, profile, output: join(staging, 'contracts') }) + '\n'
      );
    });
    const definition = {
      schemaVersion: 1,
      key: profile.key,
      version: profile.version,
      kind: 'external',
      meta: {
        name: profile.name,
        summary: 'Klein 从项目源码编译的网页应用能力。',
        publisher: { name: 'Klein' },
        tags: ['Klein', '源码编译'],
        categories: ['productivity']
      },
      components: [
        { key: 'engine', driver: 'mcp', connection: 'compiled-engine' },
        { key: 'guide', driver: 'skill', entry: 'skills/use-compiled-app/SKILL.md' }
      ],
      capabilities: [
        {
          key: 'tools',
          kind: 'discovery',
          component: 'engine',
          exports: { mode: 'allowlist', names: extraction.exports }
        },
        {
          key: 'guide',
          kind: 'instruction',
          title: '使用编译应用',
          description: '在已有标签中调用源码生成的工具。',
          implementation: { component: 'guide', export: 'instruction' },
          permissionKeys: []
        }
      ],
      entrypoints: [
        {
          key: 'use',
          action: 'use-in-session',
          title: '在会话中使用',
          capabilityKeys: ['tools', 'guide']
        },
        {
          key: 'configure',
          action: 'configure',
          title: '配置应用引擎',
          target: { kind: 'connection', key: 'compiled-engine' }
        }
      ],
      requirements: {
        hosts: ['desktop'],
        connections: [
          {
            key: 'compiled-engine',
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
    await writeFile(join(staging, 'app.yaml'), JSON.stringify(definition, null, 2) + '\n');
    await mkdir(join(staging, 'engine'));
    for (const file of ['server.mjs', 'host-adapter.mjs', 'capability-runner.py'])
      await copyFile(join(here, 'engine', file), join(staging, 'engine', file));
    await mkdir(join(staging, 'skills/use-compiled-app'), { recursive: true });
    await writeFile(
      join(staging, 'skills/use-compiled-app/SKILL.md'),
      `---\nname: use-compiled-app\ndescription: 使用 ${profile.name} 应用访问当前会话中已登录的网站标签，读取源码契约覆盖的数据。\n---\n\n选择当前会话已有的浏览器 resourceId，并把业务参数放入 input。引擎复用该标签的登录态；不要传递 Cookie、密码或浏览器调试地址。\n\n先读取工作区，再读取项目列表和详情。工作区参数使用返回的 slug；项目详情参数使用项目列表中的 id（UUID），不能使用 identifier、项目短标识或名称。工具描述与 contracts/catalog.json 提供参数契约。\n\n此版本只发布已解析的 GET 工具。HTTP 成功表示收到响应，业务结论应依据响应内容。登录过期、标签导航、授权撤销或源码版本变化时，根据错误恢复后再调用。没有原生写入绑定与读回证据的操作不能声称已执行。\n`
    );
    const provenance = {
      schema: 'keeco.klein-app/1',
      commits,
      compilerPatchSha256: sha(expectedPatch),
      catalogSha256: sha(await readFile(join(staging, 'contracts/catalog.json'))),
      profile,
      coverage: extraction.coverage,
      sourceHashes: extraction.sourceHashes,
      exports: extraction.exports,
      verification: 'compiled_not_live_verified',
      runtimeMode: 'source-bound-read',
      nativeWrites: 'not_published'
    };
    await writeFile(join(staging, 'provenance.json'), JSON.stringify(provenance, null, 2) + '\n');
    const parsed = validatePackage
      ? await validatePackage({ files: await packageFiles(staging) })
      : (
          await (
            await import('../../scripts/read-application-package.mjs')
          ).readApplicationPackage(staging)
        ).parsed;
    await rename(staging, output);
    return {
      directory: output,
      key: parsed.definition.key,
      artifactDigest: parsed.artifactDigest,
      tools: extraction.exports,
      coverage: extraction.coverage
    };
  } catch (error) {
    await rm(staging, { recursive: true, force: true });
    throw error;
  }
}
export async function packageFiles(root) {
  const files = [];
  let bytes = 0;
  async function visit(path, prefix = '', depth = 0) {
    if (depth > 32) throw Error('Package nesting limit');
    for (const entry of await readdir(path, { withFileTypes: true })) {
      const name = prefix + entry.name,
        location = join(path, entry.name);
      if (entry.isSymbolicLink()) throw Error('Package symlink rejected');
      if (entry.isDirectory()) await visit(location, name + '/', depth + 1);
      else if (entry.isFile()) {
        const data = await readFile(location);
        bytes += data.length;
        if (bytes > 64 * 1024 * 1024 || files.length >= 4096) throw Error('Package size limit');
        files.push({ path: name, base64: data.toString('base64') });
      } else throw Error('Package must contain regular files');
    }
  }
  await visit(root);
  return files;
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({
    options: Object.fromEntries(
      ['source', 'compiler', 'runtime', 'python', 'profile', 'out'].map((key) => [
        key,
        { type: 'string' }
      ])
    )
  });
  for (const key of ['source', 'compiler', 'runtime', 'python', 'profile', 'out'])
    if (!values[key]) throw Error('Missing --' + key);
  console.log(
    JSON.stringify(
      await compileApplication({
        ...values,
        output: values.out,
        profile: JSON.parse(await readFile(values.profile, 'utf8'))
      }),
      null,
      2
    )
  );
}
