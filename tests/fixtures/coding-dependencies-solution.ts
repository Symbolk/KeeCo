// Only used to verify the acceptance scenario; never copied into a model run.
export const dependencySolution: Record<string, string> = {
  'src/config.ts': `import {parse} from 'yaml';
import type {Task} from './types.js';
export function parseTasks(text: string): Task[] {
  const value: unknown = parse(text);
  const mapping = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
  const id = (v: unknown): string => {if(typeof v !== 'string' || !v.trim()) throw Error('invalid id');return v.trim()};
  if(!mapping(value) || !Array.isArray(value.tasks)) throw Error('invalid tasks');
  const seen=new Set<string>();
  const tasks=value.tasks.map((item: unknown): Task => {
    if(!mapping(item)) throw Error('invalid task');
    const key=id(item.id);if(seen.has(key)) throw Error('duplicate id');seen.add(key);
    const needs=item.needs === undefined ? [] : item.needs;
    if(!Array.isArray(needs)) throw Error('invalid needs');
    return {id:key,needs:[...new Set(needs.map(id))]};
  });
  for(const task of tasks) for(const need of task.needs) if(!seen.has(need)) throw Error('unknown dependency');
  return tasks;
}
`,
  'src/graph.ts': `import type {Task} from './types.js';
export function orderTasks(tasks: Task[]): string[] {
  const remaining=new Map<string, Task>();
  for(const task of tasks) {if(remaining.has(task.id)) throw Error('duplicate id');remaining.set(task.id,task)}
  for(const task of tasks) for(const need of task.needs) if(!remaining.has(need)) throw Error('unknown dependency');
  const done=new Set<string>(),result:string[]=[];
  while(remaining.size) {
    const ready=[...remaining.values()].filter(t=>t.needs.every(id=>done.has(id))).map(t=>t.id).sort();
    if(!ready.length) throw Error('cycle');
    const next=ready[0]!;remaining.delete(next);done.add(next);result.push(next);
  }
  return result;
}
`
};
