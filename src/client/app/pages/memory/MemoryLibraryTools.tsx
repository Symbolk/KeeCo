import { Disclosure } from '@keeco/components/basic';
import { interfaceCopy as copy } from '@keeco/shared/interfaceCopy';

const labels = new Map(
  Object.entries({
    memory: '记忆',
    evolution: '技能',
    skill: '技能',
    shortcut: '常用语',
    kb: '知识库',
    raw: '知识库',
    db: '表格',
    graph: '图谱',
    operation: '工作区',
    build: '工作区',
    workspace: '工作区'
  })
);

// Names come from the authorized server's discovery result. A new prefix must
// remain visible even when it doesn't have a presentation group yet.
export function MemoryLibraryTools({ tools }: { tools: string[] }) {
  const groups: Record<string, string[]> = {};
  for (const tool of tools) {
    const group = labels.get(tool.split('_', 1)[0] ?? '') ?? '其他';
    (groups[group] ??= []).push(tool);
  }
  return (
    <Disclosure>
      <Disclosure.Summary>
        {copy('服务提供的工具（{{count}}）', { count: tools.length })}
      </Disclosure.Summary>
      <dl>
        {Object.entries(groups).map(([label, names]) => (
          <div key={label}>
            <dt>{copy(label)}</dt>
            <dd>
              <ul aria-label={copy(label)}>
                {names.map((name) => (
                  <li key={name}>{name}</li>
                ))}
              </ul>
            </dd>
          </div>
        ))}
      </dl>
    </Disclosure>
  );
}
