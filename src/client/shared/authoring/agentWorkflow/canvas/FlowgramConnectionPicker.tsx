import type { WorkflowNativeNodeKind } from '@keeco/shared/agent-lifecycle';
import { UnifiedSearchInput } from '@keeco/components/basic/UnifiedSearchInput';
import { Button, Empty, Typography } from '@keeco/components/basic';
import { ArrowRight, X } from 'lucide-react';
import { useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { selectCanvasCatalogMaterials } from '../components/NodeCatalog';
import { workflowControlPortLabel } from '../model/workflowPorts';

const { Text } = Typography;

interface FlowgramConnectionPickerProps {
  sourceTitle: string;
  sourcePort: string;
  hasDownstream?: boolean;
  position: { x: number; y: number };
  onSelect: (kind: WorkflowNativeNodeKind) => void;
  onClose: () => void;
}

/**
 * Continuation picker opened by FlowGram's native onDragLineEnd event.
 * Selecting a material inserts it on the exact output the user dragged from.
 */
export function FlowgramConnectionPicker({
  sourceTitle,
  sourcePort,
  position,
  onSelect,
  onClose
}: FlowgramConnectionPickerProps) {
  const [keyword, setKeyword] = useState('');
  const [showAdvanced, setShowAdvanced] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);
  const visible = useMemo(() => {
    return selectCanvasCatalogMaterials(keyword, showAdvanced);
  }, [keyword, showAdvanced]);

  const handleListKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const list = listRef.current;
    if (!list) return;
    const page = Math.max(list.clientHeight - 32, 32);
    if (event.key === 'PageDown') list.scrollTop += page;
    else if (event.key === 'PageUp') list.scrollTop -= page;
    else if (event.key === 'Home') list.scrollTop = 0;
    else if (event.key === 'End') list.scrollTop = list.scrollHeight;
    else return;
    event.preventDefault();
    event.stopPropagation();
  };

  return (
    <section
      className="agent-workbench-connection-picker"
      data-flowgram-connection-picker
      data-flowgram-node-interactive
      role="dialog"
      aria-label="选择下一个节点"
      style={{ left: position.x, top: position.y }}
      onMouseDown={(event) => event.stopPropagation()}
      onPointerDown={(event) => event.stopPropagation()}
      onWheel={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return;
        event.preventDefault();
        onClose();
      }}
    >
      <header>
        <div>
          <strong>选择下一个节点</strong>
          <Text type="secondary" ellipsis={{ tooltip: `${sourceTitle} · ${sourcePort}` }}>
            {sourceTitle} · {workflowControlPortLabel(sourcePort)}
          </Text>
        </div>
        <Button
          type="text"
          size="small"
          icon={<X size={15} aria-hidden />}
          aria-label="关闭下一步选择"
          onClick={onClose}
        />
      </header>
      <UnifiedSearchInput
        autoFocus
        allowClear
        value={keyword}

        placeholder="搜索节点"
        aria-label="搜索下一个节点"
        onChange={(value) => setKeyword(value)}
      />
      <div
        ref={listRef}
        className="agent-workbench-connection-picker-list"
        role="list"
        aria-label="可选节点"
        tabIndex={0}
        onKeyDown={handleListKeyDown}
      >
        {visible.length > 0 ? (
          visible.map(({ kind, title, description, icon: Icon }) => (
            <div role="listitem" key={kind}>
              <button
                type="button"
                className="agent-workbench-connection-picker-item"
                onClick={() => onSelect(kind)}
              >
                <span className="agent-workbench-connection-picker-icon">
                  <Icon size={16} aria-hidden />
                </span>
                <span>
                  <strong>{title}</strong>
                  <small>{description}</small>
                </span>
                <ArrowRight size={14} aria-hidden />
              </button>
            </div>
          ))
        ) : (
          <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="没有匹配的节点" />
        )}
      </div>
      {!keyword.trim() ? (
        <footer>
          <Button
            type="link"
            size="small"
            className="agent-workbench-connection-picker-scope"
            aria-label={showAdvanced ? '只显示常用节点' : '显示高级节点'}
            aria-pressed={showAdvanced}
            onClick={() => setShowAdvanced((current) => !current)}
          >
            {showAdvanced ? '只看常用' : '高级节点'}
          </Button>
        </footer>
      ) : null}
    </section>
  );
}
