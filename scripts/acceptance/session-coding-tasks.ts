import { importFiles } from './session-coding-import.js';
export const tasks = {
  resume: '导入中断后能继续，同一条记录只导入一次，旧数据还能读取。',
  create:
    '写一个 Node 命令行工具，接收 JSON 日志文件的路径，文件里是带 level 字段的记录数组。输出一个 JSON 对象，给出每种级别的条数。空数组输出空对象，输入无效要报错并以非零状态退出。请附上自动化测试和使用示例。',
  feature:
    '文件清单工具需要能按最小字节数筛选，等于下限也要保留。还能和原有扩展名筛选一起用。请补测试和使用示例。',
  bug: '文件清单按 txt 筛选时会漏掉后缀是大写的文件。请复现并修好，再补一个回归测试。'
};
export type Task = keyof typeof tasks;
export function filesFor(task: Task): Record<string, string> {
  if (task === 'resume') return importFiles;
  if (task === 'create') return {};
  return {
    'package.json': JSON.stringify({
      name: 'inventory-cli',
      private: true,
      type: 'module',
      bin: { inventory: 'bin/inventory.mjs' },
      scripts: { test: 'node --test' }
    }),
    'README.md':
      '# File inventory\n\nPass a JSON array of {path,bytes} records. Output is a JSON array of matching paths in input order.\n\nUsage: node bin/inventory.mjs records.json [--ext txt]\n',
    'bin/inventory.mjs': `import {readFileSync} from 'node:fs';
import {parse} from '../lib/options.mjs';
import {select} from '../lib/select.mjs';
const [file,...flags]=process.argv.slice(2);
console.log(JSON.stringify(select(JSON.parse(readFileSync(file,'utf8')),parse(flags))));
`,
    'lib/options.mjs': `export function parse(flags) {
  const options = {};
  for(let i=0;i<flags.length;i+=2) {
    if(flags[i]!=='--ext' || !flags[i+1]) throw Error('Invalid option');
    options.ext=flags[i+1].toLowerCase();
  }
  return options;
}
`,
    'lib/select.mjs': `import {extname} from 'node:path';
export function select(records,{ext}) {
  return records.filter(({path})=>!ext || extname(path).slice(1)${task === 'bug' ? '' : '.toLowerCase()'}===ext).map(({path})=>path);
}
`,
    'test/inventory.test.mjs': `import test from 'node:test';
import assert from 'node:assert/strict';
import {select} from '../lib/select.mjs';
import {parse} from '../lib/options.mjs';
test('plain listing and extension filter',()=>{
 const rows=[{path:'a.txt',bytes:3},{path:'b.csv',bytes:9}];
 assert.deepEqual(select(rows,parse([])),['a.txt','b.csv']);
 assert.deepEqual(select(rows,parse(['--ext','txt'])),['a.txt']);
});
`
  };
}
