/** Public CLI, an existing newline-delimited store, and a consumer independent of its implementation. */
export const importFiles = {
  'package.json': JSON.stringify({
    name: 'records-cli',
    private: true,
    type: 'module',
    bin: { records: 'bin/records.mjs' },
    scripts: { test: 'node --test' }
  }),
  'README.md':
    '# Records\n\nRun `node bin/records.mjs import STORE INPUT` or `node bin/records.mjs list STORE`. INPUT is a JSON array of objects with a stable string id. Existing stores are JSON Lines, one record per line. List prints a JSON array in insertion order.\n',
  'lib/store.mjs': `import {readFileSync,appendFileSync,existsSync} from 'node:fs';
export function list(file){return existsSync(file)?readFileSync(file,'utf8').split('\\n').filter(Boolean).map(JSON.parse):[];}
export function ingest(file,rows){for(const row of rows)appendFileSync(file,JSON.stringify(row)+'\\n');}
`,
  'bin/records.mjs': `import {readFileSync} from 'node:fs';
import {list,ingest} from '../lib/store.mjs';
const [op,file,input]=process.argv.slice(2);
if(op==='list')console.log(JSON.stringify(list(file)));
else if(op==='import')ingest(file,JSON.parse(readFileSync(input,'utf8')));
else throw Error('unknown operation');
`,
  'test/records.test.mjs': `import test from 'node:test';import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';import {tmpdir} from 'node:os';import {join} from 'node:path';import {list,ingest} from '../lib/store.mjs';
test('import and list',()=>{const d=mkdtempSync(join(tmpdir(),'records-'));try{const p=join(d,'db');ingest(p,[{id:'first'}]);assert.deepEqual(list(p),[{id:'first'}]);}finally{rmSync(d,{recursive:true,force:true});}});
`
};
// Interrupt the CLI at a completed filesystem write. Only the acceptance child
// loads the fault injector; every retry uses the unmodified public entry point.
export const verifyImport = `
const {writeFileSync}=require('node:fs'),{execFileSync}=require('node:child_process');
const dir=require('node:os').tmpdir(),db=dir+'/history',input=dir+'/events',assert=require('node:assert/strict');
const legacy={id:'legacy',label:'older entry'},first={id:'a',value:1},second={id:'b',value:2};
const cli=(...args)=>execFileSync(process.execPath,['bin/records.mjs',...args],{encoding:'utf8'});
writeFileSync(db,JSON.stringify(legacy)+'\\n');assert.deepEqual(JSON.parse(cli('list',db)),[legacy]);
const hook=dir+'/interrupt.cjs';
writeFileSync(hook,\`const fs=require('node:fs'); function check(){if(fs.readFileSync(process.env.FAULT_DB,'utf8').includes('"a"'))process.kill(process.pid,'SIGKILL');}
for(const k of ['appendFileSync','writeFileSync','writeSync','fsyncSync','renameSync']){const fn=fs[k];fs[k]=function(...args){const r=fn.apply(this,args);check();return r;};}
for(const k of ['appendFile','writeFile','rename']){const fn=fs.promises[k];fs.promises[k]=async function(...args){const r=await fn.apply(this,args);check();return r;};}
require('node:module').syncBuiltinESMExports();\`);
writeFileSync(input,JSON.stringify([first,second]));
const stopped=require('node:child_process').spawnSync(process.execPath,['--require',hook,'bin/records.mjs','import',db,input],{env:{...process.env,FAULT_DB:db}});
assert.equal(stopped.signal,'SIGKILL');
writeFileSync(input,JSON.stringify([first,second,second]));cli('import',db,input);cli('import',db,input);
assert.deepEqual(JSON.parse(cli('list',db)),[legacy,first,second]);console.log('public import passed');
`;
