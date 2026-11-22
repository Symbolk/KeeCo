import { ConversationContentButton } from '@keeco/components/advanced/ConversationContent';
import { useMemo } from 'react';
import {
  Background,
  Controls,
  Handle,
  MarkerType,
  Position,
  ReactFlow,
  type Node,
  type NodeProps
} from '@xyflow/react';
import { Check, Circle, CircleAlert, Clock3, LoaderCircle } from 'lucide-react';
import { interfaceCopy as copy } from '@keeco/shared/interfaceCopy';
import { useCompactViewport } from '../../shared/hooks/useCompactViewport';
import { taskStatus, type CollaborationTask } from './collaborationTasks';
import '@xyflow/react/dist/style.css';
import './taskDependencyGraph.css';

type TaskNode = Node<
  {
    task: CollaborationTask;
    current: boolean;
    compact: boolean;
  },
  'task'
>;

function TaskCard({ data }: NodeProps<TaskNode>) {
  const { task, compact } = data;
  const attention =
    task.resultValid === false ||
    ['failed', 'waiting_question', 'awaiting_resolution'].includes(task.state);
  const done = !attention && ['succeeded', 'settled'].includes(task.state);
  const Icon = attention
    ? CircleAlert
    : done
      ? Check
      : task.state === 'dispatched'
        ? LoaderCircle
        : task.state === 'pending'
          ? Clock3
          : Circle;
  return (
    <>
      <Handle type="target" position={compact ? Position.Top : Position.Left} />
      <ConversationContentButton
        kind="task"
        type="button"
        className="sess-graph-task nodrag"
        aria-pressed={data.current}
        title={task.title}
      >
        <strong>{task.title}</strong>
        <span data-tone={attention ? 'attention' : done ? 'done' : 'normal'}>
          <Icon aria-hidden size={13} />
          {taskStatus(task)}
        </span>
      </ConversationContentButton>
      <Handle type="source" position={compact ? Position.Bottom : Position.Right} />
    </>
  );
}
const nodeTypes = { task: TaskCard };

/** Order the visible facts by dependency depth. Unresolved cycles stay visible with their actual edges. */
export function taskLayout(tasks: CollaborationTask[]) {
  const byId = new Map(tasks.map((task) => [task.id, task]));
  const remaining = new Map<string, number>();
  const dependents = new Map<string, string[]>();
  const edges = [];
  const depth = new Map<string, number>();
  const ready: string[] = [];
  for (const task of tasks) {
    const waits = [...new Set(task.waits)].filter((id) => byId.has(id));
    remaining.set(task.id, waits.length);
    if (!waits.length) {
      ready.push(task.id);
      depth.set(task.id, 0);
    }
    for (const id of waits) {
      const next = dependents.get(id) ?? [];
      next.push(task.id);
      dependents.set(id, next);
      edges.push({
        id: JSON.stringify([id, task.id]),
        source: id,
        target: task.id,
        markerEnd: { type: MarkerType.ArrowClosed }
      });
    }
  }
  for (const id of ready) {
    for (const next of dependents.get(id) ?? []) {
      depth.set(next, Math.max(depth.get(next) ?? 0, depth.get(id)! + 1));
      const count = remaining.get(next)! - 1;
      remaining.set(next, count);
      if (!count) ready.push(next);
    }
  }
  const last = Math.max(0, ...depth.values()) + 1;
  const columns: CollaborationTask[][] = [];
  for (const task of tasks) {
    const col = remaining.get(task.id) ? last : depth.get(task.id)!;
    (columns[col] ??= []).push(task);
  }
  return { columns, edges };
}

export default function TaskDependencyGraph({
  tasks,
  current,
  select
}: {
  tasks: CollaborationTask[];
  current: string | undefined;
  select: (id: string) => void;
}) {
  const compact = useCompactViewport();
  const { columns, edges } = useMemo(() => taskLayout(tasks), [tasks]);
  const nodes: TaskNode[] = columns.flatMap((column, layer) =>
    column.map((task, i) => {
      const offset = i - (column.length - 1) / 2;
      return {
        id: task.id,
        type: 'task',
        position: compact
          ? { x: offset * 150, y: layer * 108 }
          : { x: layer * 216, y: offset * 94 },
        data: { task, current: current === task.id, compact }
      };
    })
  );
  return (
    <div role="region" aria-label={copy('任务依赖图')} className="sess-task-graph">
      <ReactFlow
        key={compact ? 'vertical' : 'horizontal'}
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        onNodeClick={(_, node) => select(node.id)}
        fitView
        fitViewOptions={{ padding: 0.13, maxZoom: 1, minZoom: 0.56 }}
        minZoom={0.15}
        maxZoom={2}
        nodesFocusable={false}
        edgesFocusable={false}
        elementsSelectable={false}
        nodesDraggable={false}
        nodesConnectable={false}
        deleteKeyCode={null}
        zoomOnScroll={false}
        preventScrolling={false}
        ariaLabelConfig={{
          'controls.ariaLabel': copy('图表工具'),
          'controls.zoomIn.ariaLabel': copy('放大'),
          'controls.zoomOut.ariaLabel': copy('缩小'),
          'controls.fitView.ariaLabel': copy('适应画布')
        }}
      >
        <Background gap={18} size={1} />
        <Controls
          showInteractive={false}
          orientation="horizontal"
          fitViewOptions={{ padding: 0.13, maxZoom: 1 }}
        />
      </ReactFlow>
    </div>
  );
}
