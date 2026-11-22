import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import {
  WorkflowDocument,
  WorkflowDragService,
  useClientContext,
  useService
} from '@flowgram.ai/free-layout-editor';
import type { WorkflowSecurityMaterial } from '@keeco/shared/api/types/agentLifecycle';
import { UnifiedSearchInput } from '@keeco/components/basic/UnifiedSearchInput';
import { Button, Empty, Tooltip, Typography } from '@keeco/components/basic';
import { PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  selectCanvasCatalogMaterials,
  type NodeMaterial,
  type WorkflowCatalogMaterialKey
} from '../components/NodeCatalog';
import { WORKFLOW_NODE_CATALOG_GROUP_ORDER } from '../model/workflowNodeCatalog';
import type { WorkflowCatalogInsertionContext } from '../model/workflowPorts';

const { Text } = Typography;
const DRAG_START_DISTANCE = 6;

const GROUPS = WORKFLOW_NODE_CATALOG_GROUP_ORDER;

interface FlowgramMaterialPanelProps {
  disabled?: boolean;
  expanded?: boolean;
  onExpandedChange?: (expanded: boolean) => void;
  onAdded?: (
    key: WorkflowCatalogMaterialKey,
    nodeId: string,
    position: { x: number; y: number }
  ) => void;
  onAdd?: (key: WorkflowCatalogMaterialKey) => void;
  insertionContext?: WorkflowCatalogInsertionContext;
  securityMaterial?: WorkflowSecurityMaterial;
}

/**
 * FlowGram-native material rail: drag uses WorkflowDragService so nodes land
 * on the Free Layout canvas without a separate MIME protocol.
 */
export function FlowgramMaterialPanel({
  disabled,
  expanded = false,
  onExpandedChange,
  onAdded,
  onAdd,
  securityMaterial
}: FlowgramMaterialPanelProps) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const [keyword, setKeyword] = useState('');
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [draggingKey, setDraggingKey] = useState<WorkflowCatalogMaterialKey>();
  const pendingDragCleanupRef = useRef<(() => void) | null>(null);
  const suppressClickKeyRef = useRef<WorkflowCatalogMaterialKey | undefined>(undefined);
  const dragService = useService(WorkflowDragService);
  const workflowDocument = useService(WorkflowDocument);
  const context = useClientContext();

  const visible = useMemo(
    () =>
      selectCanvasCatalogMaterials(
        expanded ? keyword : '',
        expanded && showAdvanced,
        securityMaterial
      ).filter(({ kind }) => {
        const registry = workflowDocument.getNodeRegistry(kind);
        if (registry.meta?.nodePanelVisible === false || !(registry.canAdd?.(context) ?? true)) {
          return false;
        }
        return true;
      }),
    [
      context,
      expanded,
      keyword,
      securityMaterial,
      showAdvanced,
      workflowDocument,
      interfaceLanguage
    ]
  );

  useEffect(
    () => () => {
      pendingDragCleanupRef.current?.();
    },
    []
  );

  async function startDrag(material: NodeMaterial, event: React.MouseEvent<HTMLElement>) {
    if (disabled || material.disabledReason) return;
    const source = event.currentTarget;
    const registry = workflowDocument.getNodeRegistry(material.kind);
    const json = registry.onAdd?.(context) ?? {
      id: `${material.kind.toLowerCase()}-${Date.now()}`,
      type: material.kind
    };
    setDraggingKey(material.key);
    try {
      const added = await dragService.startDragCard(material.kind, event, json, () =>
        createDragPreview(material, source)
      );
      if (added) {
        const position = added.transform.position;
        onAdded?.(material.key, String(added.id), {
          x: position.x,
          y: position.y
        });
      }
    } finally {
      setDraggingKey(undefined);
    }
  }

  function prepareDrag(material: NodeMaterial, event: React.MouseEvent<HTMLElement>) {
    if (disabled || material.disabledReason || event.button !== 0) return;
    pendingDragCleanupRef.current?.();

    const source = event.currentTarget;
    const origin = { x: event.clientX, y: event.clientY };
    const dragEvent = {
      clientX: event.clientX,
      clientY: event.clientY,
      currentTarget: source
    } as React.MouseEvent<HTMLElement>;

    const cleanup = () => {
      document.removeEventListener('mousemove', handleMouseMove);
      document.removeEventListener('mouseup', handleMouseUp);
      if (pendingDragCleanupRef.current === cleanup) {
        pendingDragCleanupRef.current = null;
      }
    };
    const handleMouseMove = (moveEvent: MouseEvent) => {
      const distance = Math.hypot(moveEvent.clientX - origin.x, moveEvent.clientY - origin.y);
      if (distance < DRAG_START_DISTANCE) return;
      cleanup();
      suppressClickKeyRef.current = material.key;
      void startDrag(material, dragEvent).finally(() => {
        window.setTimeout(() => {
          if (suppressClickKeyRef.current === material.key) {
            suppressClickKeyRef.current = undefined;
          }
        }, 0);
      });
    };
    const handleMouseUp = () => cleanup();

    pendingDragCleanupRef.current = cleanup;
    document.addEventListener('mousemove', handleMouseMove);
    document.addEventListener('mouseup', handleMouseUp);
  }

  function addMaterial(material: NodeMaterial) {
    if (disabled || material.disabledReason || suppressClickKeyRef.current === material.key) return;
    onAdd?.(material.key);
  }

  return (
    <section
      className={['agent-workbench-catalog', expanded ? 'is-expanded' : 'is-compact'].join(' ')}
      aria-label={interfaceCopy('节点组件')}
    >
      <div className="agent-workbench-panel-heading agent-workbench-material-panel-heading">
        <Tooltip
          title={expanded ? interfaceCopy('收起节点库') : interfaceCopy('展开节点库')}
          placement="right"
        >
          <Button
            type="text"
            size="small"
            className="agent-workbench-catalog-toggle"
            icon={
              expanded ? (
                <PanelLeftClose size={16} aria-hidden />
              ) : (
                <PanelLeftOpen size={16} aria-hidden />
              )
            }
            aria-label={expanded ? interfaceCopy('收起节点库') : interfaceCopy('展开节点库')}
            onClick={() => onExpandedChange?.(!expanded)}
          />
        </Tooltip>
        {expanded ? (
          <div>
            <strong>{interfaceCopy('节点组件')}</strong>
          </div>
        ) : null}
        {expanded && !keyword.trim() ? (
          <Button
            type="text"
            size="small"
            className="agent-workbench-catalog-scope-toggle"
            aria-label={
              showAdvanced ? interfaceCopy('只显示常用节点') : interfaceCopy('显示高级节点')
            }
            aria-pressed={showAdvanced}
            onClick={() => setShowAdvanced((current) => !current)}
          >
            {showAdvanced ? interfaceCopy('只看常用') : interfaceCopy('高级节点')}
          </Button>
        ) : null}
        <span aria-label={interfaceCopy('{{v0}} 个可用节点', { v0: visible.length })}>
          {visible.length}
        </span>
      </div>
      {expanded ? (
        <UnifiedSearchInput
          allowClear
          value={keyword}

          placeholder={interfaceCopy('搜索节点')}
          aria-label={interfaceCopy('搜索节点')}
          onChange={(value) => setKeyword(value)}
        />
      ) : null}
      <div className="agent-workbench-material-groups">
        {visible.length > 0 ? (
          GROUPS.map((group) => {
            const materials = visible.filter((material) => material.group === group);
            if (materials.length === 0) return null;
            return (
              <div className="agent-workbench-material-group" key={group}>
                <Text type="secondary">{interfaceCopy(group)}</Text>
                <div className="agent-workbench-material-list">
                  {materials.map((material, index) => {
                    const Icon = material.icon;
                    return (
                      <Tooltip
                        title={
                          <span className="agent-workbench-material-tooltip">
                            <strong>
                              {interfaceCopy(
                                material.title === '开始' ? '工作流开始节点' : material.title
                              )}
                            </strong>
                            <StatusNotice
                              as="span"
                              tone={material.disabledReason != null ? 'warning' : 'info'}
                            >
                              {material.disabledReason ?? interfaceCopy(material.description)}
                            </StatusNotice>
                          </span>
                        }
                        placement={!expanded && index % 2 === 0 ? 'left' : 'right'}
                        mouseEnterDelay={0.25}
                        classNames={{ root: 'agent-workbench-material-tooltip-popup' }}
                        key={material.key}
                      >
                        <Button
                          className={[
                            'agent-workbench-material',
                            draggingKey === material.key ? 'is-dragging' : ''
                          ]
                            .filter(Boolean)
                            .join(' ')}
                          disabled={disabled || Boolean(material.disabledReason)}
                          onMouseDown={(event) => {
                            event.stopPropagation();
                            prepareDrag(material, event);
                          }}
                          onClick={(event) => {
                            event.preventDefault();
                            event.stopPropagation();
                            addMaterial(material);
                          }}
                          aria-label={interfaceCopy('添加{{v0}}节点', {
                            v0: interfaceCopy(
                              material.title === '开始' ? '工作流开始节点' : material.title
                            )
                          })}
                        >
                          <span className="agent-workbench-material-icon">
                            <Icon size={17} aria-hidden />
                          </span>
                          <span className="agent-workbench-material-copy">
                            <strong>
                              {interfaceCopy(
                                material.title === '开始' ? '工作流开始节点' : material.title
                              )}
                            </strong>
                            <small>{interfaceCopy(material.description)}</small>
                          </span>
                        </Button>
                      </Tooltip>
                    );
                  })}
                </div>
              </div>
            );
          })
        ) : (
          <Empty
            image={Empty.PRESENTED_IMAGE_SIMPLE}
            description={interfaceCopy('没有匹配的节点')}
            className="agent-workbench-material-empty"
          />
        )}
      </div>
    </section>
  );
}

function createDragPreview(material: NodeMaterial, source: HTMLElement) {
  const preview = document.createElement('div');
  preview.className = 'agent-workbench-material-drag-preview';

  const icon = source.querySelector('.agent-workbench-material-icon')?.cloneNode(true);
  if (icon) preview.append(icon);

  const copy = document.createElement('span');
  const title = document.createElement('strong');
  title.textContent = interfaceCopy(material.title === '开始' ? '工作流开始节点' : material.title);
  copy.append(title);
  preview.append(copy);

  return preview;
}
