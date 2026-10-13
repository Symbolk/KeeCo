import { Button as ControlButton } from '@keeco/components/basic/Controls';
import type { WorkflowNodeSpec } from '@keeco/shared/agent-lifecycle';
import { UnifiedSearchInput } from '@keeco/components/basic/UnifiedSearchInput';
import { Empty, Modal, Typography } from '@keeco/components/basic';
import { useEffect, useMemo, useState } from 'react';
import {
  buildWorkflowNodeDisplayLabels,
  workflowNodeRuntimePresentation
} from '../model/workflowExecutionPresentation';
import { nativeNodeMaterials } from './NodeCatalog';

const { Text } = Typography;

interface WorkflowNodeFinderProps {
  open: boolean;
  nodes: readonly WorkflowNodeSpec[];
  selectedNodeId?: string;
  issueCountByNodeId?: ReadonlyMap<string, number>;
  runtimeStatusByNodeId?: ReadonlyMap<string, string>;
  onClose: () => void;
  onSelect: (nodeId: string) => void;
}

const MATERIAL_BY_KIND = new Map(nativeNodeMaterials.map((material) => [material.kind, material]));

export function WorkflowNodeFinder({
  open,
  nodes,
  selectedNodeId,
  issueCountByNodeId,
  runtimeStatusByNodeId,
  onClose,
  onSelect
}: WorkflowNodeFinderProps) {
  const [keyword, setKeyword] = useState('');
  const results = useMemo(() => findWorkflowNodes(nodes, keyword), [keyword, nodes]);

  useEffect(() => {
    if (!open) setKeyword('');
  }, [open]);

  function selectFirstResult() {
    const first = results[0];
    if (first) onSelect(first.node.id);
  }

  return (
    <Modal
      open={open}
      title="定位节点"
      footer={null}
      overlaySize="full"
      className="agent-workbench-node-finder-modal"
      destroyOnHidden
      onCancel={onClose}
    >
      <div className="agent-workbench-node-finder">
        <UnifiedSearchInput
          autoFocus
          allowClear
          value={keyword}

          placeholder="按节点名称或用途搜索"
          aria-label="搜索画布节点"
          onChange={(value) => setKeyword(value)}
          onPressEnter={selectFirstResult}
        />
        <div className="agent-workbench-node-finder-summary">
          <Text type="secondary">
            {keyword.trim() ? `找到 ${results.length} 个节点` : `共 ${nodes.length} 个节点`}
          </Text>
          <Text type="secondary">回车定位第一个结果</Text>
        </div>
        {results.length > 0 ? (
          <div className="agent-workbench-node-finder-results" aria-label="工作流节点搜索结果">
            {results.map(({ node, material, label }) => {
              const Icon = material?.icon;
              const issueCount = issueCountByNodeId?.get(node.id) ?? 0;
              const runtimeStatus = runtimeStatusByNodeId?.get(node.id);
              const runtimePresentation = runtimeStatus
                ? workflowNodeRuntimePresentation(runtimeStatus)
                : undefined;
              return (
                <ControlButton
                  htmlType="button"
                  className={[
                    'agent-workbench-node-finder-result',
                    node.id === selectedNodeId ? 'is-selected' : ''
                  ]
                    .filter(Boolean)
                    .join(' ')}
                  aria-label={`定位${label}`}
                  key={node.id}
                  onClick={() => onSelect(node.id)}
                >
                  <span className="agent-workbench-node-finder-icon">
                    {Icon ? <Icon size={17} aria-hidden /> : null}
                  </span>
                  <span className="agent-workbench-node-finder-copy">
                    <span>
                      <strong>{label}</strong>
                    </span>
                    <small>{material?.description ?? '工作流节点'}</small>
                  </span>
                  <span className="agent-workbench-node-finder-state">
                    {node.id === selectedNodeId ? <small>当前节点</small> : null}
                    {issueCount > 0 ? (
                      <small className="has-error">{issueCount} 个问题</small>
                    ) : null}
                    {runtimePresentation ? (
                      <small className={runtimePresentation.tone}>
                        {runtimePresentation.label}
                      </small>
                    ) : null}
                  </span>
                </ControlButton>
              );
            })}
          </div>
        ) : (
          <Empty
            image={Empty.PRESENTED_IMAGE_SIMPLE}
            description="没有匹配的画布节点"
            className="agent-workbench-node-finder-empty"
          />
        )}
      </div>
    </Modal>
  );
}

function findWorkflowNodes(nodes: readonly WorkflowNodeSpec[], keyword: string) {
  const normalizedKeyword = normalizeNodeSearch(keyword);
  const displayLabels = buildWorkflowNodeDisplayLabels(nodes);
  return nodes
    .map((node, index) => {
      const material = MATERIAL_BY_KIND.get(node.kind);
      const label = displayLabels.get(node.id) ?? material?.title ?? node.kind;
      const haystack = normalizeNodeSearch(
        `${label} ${material?.description ?? ''} ${node.kind} ${node.id}`
      );
      return {
        node,
        material,
        label,
        index,
        score: normalizedKeyword
          ? nodeSearchScore(normalizedKeyword, normalizeNodeSearch(label), node.id, haystack)
          : 0
      };
    })
    .filter(({ score }) => !normalizedKeyword || score >= 0)
    .sort((left, right) => right.score - left.score || left.index - right.index);
}

function nodeSearchScore(keyword: string, title: string, nodeId: string, haystack: string) {
  const normalizedNodeId = normalizeNodeSearch(nodeId);
  if (normalizedNodeId === keyword || title === keyword) return 4;
  if (normalizedNodeId.startsWith(keyword) || title.startsWith(keyword)) return 3;
  if (normalizedNodeId.includes(keyword) || title.includes(keyword)) return 2;
  return haystack.includes(keyword) ? 1 : -1;
}

function normalizeNodeSearch(value: string) {
  return value.trim().toLocaleLowerCase('zh-CN');
}
