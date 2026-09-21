import { Segmented } from 'antd';
import { useMemo, useState } from 'react';
import {
  Background,
  Controls,
  ReactFlow,
  type Edge,
  type Node,
  type NodeMouseHandler
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import type { MemoryItem } from '@tlaic/shared/api';
import { deriveMemoryGraph } from './memoryItem';

export default function MemoryGraph({
  items,
  userId,
  userLabel,
  selectedId,
  onSelect
}: {
  items: MemoryItem[];
  userId: string;
  userLabel: string;
  selectedId?: string;
  onSelect: (item: MemoryItem) => void;
}) {
  const [mode, setMode] = useState<'dag' | 'center'>('dag');
  const graph = useMemo(
    () => deriveMemoryGraph(items, userId, userLabel),
    [items, userId, userLabel]
  );
  const visible = useMemo(() => {
    if (mode === 'dag' || !selectedId) return graph;
    const edges = graph.edges.filter(
      (edge) => edge.source === selectedId || edge.target === selectedId
    );
    const ids = new Set([selectedId, ...edges.flatMap((edge) => [edge.source, edge.target])]);
    return { nodes: graph.nodes.filter((node) => ids.has(node.id)), edges };
  }, [graph, mode, selectedId]);
  const nodes = useMemo<Node[]>(
    () =>
      visible.nodes.map((node, index) => {
        const center = mode === 'center' && node.id === selectedId;
        const angle = (index / Math.max(1, visible.nodes.length - 1)) * Math.PI * 2;
        const layer = node.kind === 'persona' ? 0 : node.kind === 'user' ? 1 : 2;
        return {
          id: node.id,
          data: { label: node.label },
          position:
            mode === 'center'
              ? center
                ? { x: 360, y: 220 }
                : { x: 360 + Math.cos(angle) * 260, y: 220 + Math.sin(angle) * 180 }
              : { x: 40 + (index % 4) * 230, y: 40 + layer * 180 + Math.floor(index / 4) * 35 },
          style: {
            width: 180,
            borderColor: node.id === selectedId ? '#1677ff' : '#d9d9d9',
            background: node.kind === 'persona' ? '#fff7e6' : '#fff'
          }
        };
      }),
    [mode, selectedId, visible.nodes]
  );
  const edges = useMemo<Edge[]>(
    () =>
      visible.edges.map((edge) => ({
        id: edge.id,
        source: edge.source,
        target: edge.target,
        label: edge.rel,
        animated: edge.rel === 'session'
      })),
    [visible.edges]
  );
  const handleNodeClick: NodeMouseHandler = (_event, node) => {
    const item = items.find((candidate) => candidate.id === node.id);
    if (item) onSelect(item);
  };

  return (
    <div>
      <Segmented
        value={mode}
        onChange={(value) => setMode(value as 'dag' | 'center')}
        options={[
          { label: '分层图谱', value: 'dag' },
          { label: '中心模式', value: 'center' }
        ]}
      />
      <div style={{ height: 610, marginTop: 12, border: '1px solid #f0f0f0', borderRadius: 8 }}>
        <ReactFlow
          nodes={nodes}
          edges={edges}
          nodesDraggable={false}
          nodesConnectable={false}
          elementsSelectable
          fitView
          onNodeClick={handleNodeClick}
        >
          <Background />
          <Controls showInteractive={false} />
        </ReactFlow>
      </div>
    </div>
  );
}
