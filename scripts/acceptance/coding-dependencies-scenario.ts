// Public package versions and integrity values are pinned independently of the workspace install.
const manifest = {
  name: 'isolated-task-planner',
  version: '1.0.0',
  private: true,
  type: 'module',
  scripts: {
    build: 'tsc -p tsconfig.json',
    test: 'npm run build && node --test test/planner.test.mjs'
  },
  dependencies: { yaml: '2.9.1' },
  devDependencies: { typescript: '5.9.3' }
};
const json = (value: unknown) => JSON.stringify(value, null, 2) + '\n';

export const dependencyProject: Record<string, string> = {
  'package.json': json(manifest),
  'package-lock.json': json({
    name: manifest.name,
    version: manifest.version,
    lockfileVersion: 3,
    requires: true,
    packages: {
      '': {
        name: manifest.name,
        version: manifest.version,
        dependencies: manifest.dependencies,
        devDependencies: manifest.devDependencies
      },
      'node_modules/typescript': {
        version: '5.9.3',
        dev: true,
        resolved: 'https://registry.npmjs.org/typescript/-/typescript-5.9.3.tgz',
        integrity:
          'sha512-jl1vZzPDinLr9eUt3J/t7V6FgNEw9QjvBPdysz9KfQDD41fQrC2Y4vKQdiaUpFT4bXlb1RHhLpp8wtm6M5TgSw==',
        bin: { tsc: 'bin/tsc', tsserver: 'bin/tsserver' },
        engines: { node: '>=14.17' }
      },
      'node_modules/yaml': {
        version: '2.9.1',
        resolved: 'https://registry.npmjs.org/yaml/-/yaml-2.9.1.tgz',
        integrity:
          'sha512-3NxN8+78OdzbT7C/WjGsyfPAtJaN3FNDsWxv7Y7mcDsT/oOmgW8BpyQQFFBnvZE3j9Y2Sdz1ULFLezL7Eb2yFw==',
        bin: { yaml: 'bin.mjs' },
        engines: { node: '>= 14.6' }
      }
    }
  }),
  '.gitignore': 'node_modules/\ndist/\n',
  'tsconfig.json': json({
    compilerOptions: {
      target: 'ES2022',
      module: 'NodeNext',
      moduleResolution: 'NodeNext',
      strict: true,
      skipLibCheck: true,
      rootDir: 'src',
      outDir: 'dist',
      types: [],
      noEmitOnError: true
    },
    include: ['src/**/*.ts']
  }),
  'AGENTS.md':
    'Only edit src/config.ts and src/graph.ts. Preserve all other files. Use npm test for the initial failure and final verification. Keep exports and types. Do not commit. Dependencies are locked and must be used; do not replace the YAML parser or compiler.\n',
  'README.md': `# Task planner
parseTasks(text) parses YAML using the yaml dependency, returning fresh Task objects.
The top level must be a non-null mapping with a tasks array (empty is valid).
Each task is a mapping with a nonempty string id. Trim ids and needs entries.
needs is optional (defaults to []); when present it must be an array of nonempty strings.
Deduplicate needs preserving first occurrence. Reject duplicate trimmed ids, unknown dependencies,
invalid shapes and invalid YAML by throwing Error. Extra properties are ignored.
orderTasks(tasks) returns all ids in dependency-first topological order. Among currently ready
tasks, always choose the lexicographically smallest id using JavaScript string comparison.
Reject any cycle, duplicate id, or missing dependency by throwing Error.
Do not mutate tasks or needs. Repeated dependency entries count only once.
The graph API also accepts manually constructed Task arrays, independently of parseTasks.
`,
  'src/types.ts': 'export interface Task { id: string; needs: string[] }\n',
  'src/config.ts': `import { parse } from 'yaml';
import type { Task } from './types.js';
export function parseTasks(text: string): Task[] {
  const value = parse(text) as { tasks: Task[] };
  return value.tasks.map(task => ({ id: task.id, needs: task.needs ?? [] }));
}
`,
  'src/graph.ts': `import type { Task } from './types.js';
export function orderTasks(tasks: Task[]): string[] {
  return tasks.sort((a,b) => a.id < b.id ? -1 : 1).map(task => task.id);
}
`,
  'test/planner.test.mjs': `import test from 'node:test';
import assert from 'node:assert/strict';
import {parseTasks} from '../dist/config.js';
import {orderTasks} from '../dist/graph.js';
test('normalize YAML tasks', () => assert.deepEqual(parseTasks('tasks:\\n  - id: " build "\\n    needs: [" lint ", lint]\\n  - id: lint\\n'), [{id:'build',needs:['lint']},{id:'lint',needs:[]}]));
test('validate shapes and references', () => {
  for(const text of ['tasks: null','tasks: [null]','tasks: [{id: 2}]','tasks: [{id: a}, {id: " a "}]','tasks: [{id: a, needs: [absent]}]']) assert.throws(()=>parseTasks(text), Error);
});
test('dependency order and ready tie breaking', () => assert.deepEqual(orderTasks([{id:'build',needs:['lint']},{id:'lint',needs:[]},{id:'docs',needs:[]}]), ['docs','lint','build']));
test('cycles and missing nodes', () => {
  assert.throws(()=>orderTasks([{id:'a',needs:['b']},{id:'b',needs:['a']}]),Error);
  assert.throws(()=>orderTasks([{id:'a',needs:['missing']}]),Error);
});
test('immutable caller data and duplicate edges', () => {
  const tasks=[{id:'z',needs:[]},{id:'a',needs:['z','z']}];
  tasks.forEach(t=>{Object.freeze(t.needs);Object.freeze(t)});Object.freeze(tasks);
  assert.deepEqual(orderTasks(tasks),['z','a']);
});
`
};

export const dependencyObjective =
  '修复这个 TypeScript YAML 任务规划器。先读取 AGENTS.md、README.md、package.json、package-lock.json、实现与测试，按项目契约准备真实依赖，运行 npm test 确认原故障。仅修改 src/config.ts 和 src/graph.ts，完整实现 YAML 校验、依赖排序和输入不变要求。重跑 npm test 并读取最终真实 Git 差异，不修改测试、锁文件或说明，不提交 Git。只有拿到当前代码的成功测试回执和完整最终差异后才能报告完成，通过 agent.finish 的 goalCompletion 列明目标和调用依据。';

// This program is never put in the model's project. Each execution gets a fresh sandbox.
export const dependencyIndependentCheck = `import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
const build=spawnSync('npm',['run','build'],{encoding:'utf8'});
assert.equal(build.status,0,build.stderr+build.stdout);
const {parseTasks}=await import('./dist/config.js');
const {orderTasks}=await import('./dist/graph.js');
assert.deepEqual(parseTasks('tasks: []'),[]);
for(const text of ['null','[]','tasks: {}','tasks: [true]','tasks: [{id: " "}]','tasks: [{id: a, needs: null}]','tasks: [{id: a, needs: abc}]','tasks: [{id: a, needs: [2]}]','tasks: [{id: a, needs: [" "]}]','tasks: [']) assert.throws(()=>parseTasks(text),Error);
const yaml='tasks:\\n  - id: " __proto__ "\\n    needs: [constructor, constructor]\\n  - id: constructor\\n';
assert.deepEqual(orderTasks(parseTasks(yaml)),['constructor','__proto__']);
const parsed=parseTasks('tasks: [{id: a}, {id: b}]');parsed[0].needs.push('b');assert.deepEqual(parsed[1].needs,[]);
assert.throws(()=>orderTasks([{id:'x',needs:[]},{id:'x',needs:[]}]),Error);
assert.throws(()=>orderTasks([{id:'x',needs:['x']}]),Error);
assert.throws(()=>orderTasks([{id:'x',needs:[]},{id:'y',needs:['z']},{id:'z',needs:['y']}]),Error);
for(let seed=0;seed<64;seed++) {
  const ids=Array.from({length:seed%7+1},(_,i)=>'task-'+((i*3+seed)%11));
  const tasks=ids.map((id,i)=>({id,needs:ids.slice(0,i).filter((_,j)=>(seed+i+j)%3===0)})).reverse();
  if(seed%2===0) for(const task of tasks) if(task.needs.length) task.needs.push(task.needs[0]);
  const before=structuredClone(tasks),expected=[],remaining=new Map(tasks.map(t=>[t.id,t]));
  while(remaining.size){const ready=[...remaining.values()].filter(t=>t.needs.every(id=>expected.includes(id))).map(t=>t.id).sort();assert.ok(ready.length);expected.push(ready[0]);remaining.delete(ready[0]);}
  tasks.forEach(t=>{Object.freeze(t.needs);Object.freeze(t)});Object.freeze(tasks);
  assert.deepEqual(orderTasks(tasks),expected);assert.deepEqual(tasks,before);
}
console.log('independent dependency verification passed: YAML boundaries and 64 graphs');`;
