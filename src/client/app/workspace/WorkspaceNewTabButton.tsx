import { tabCloseMenu, type TabCloseAction } from './workspaceTabActions';
import { EditorTabAction, EditorTabMenu } from '@keeco/components/advanced';
import { Plus, Maximize2, ChevronDown } from 'lucide-react';
export function WorkspaceNewTabButton({
  onNew,
  onNewResource,
  tabs = [],
  active,
  onSelect,
  onOpen,
  onClose,
  onReopen,
  dirtyTabs,
  allTabs = tabs,
  showMenu = true
}: {
  onNew?: (full?: boolean) => void;
  onNewResource?: (kind: 'browser' | 'computer') => void;
  tabs?: { key: string; title: string }[];
  active?: string | null;
  onSelect?: (key: string) => void;
  onOpen?: () => void;
  onClose?: (action: TabCloseAction) => void;
  onReopen?: () => void;
  dirtyTabs?: ReadonlySet<string>;
  allTabs?: { key: string; title: string }[];
  showMenu?: boolean;
}) {
  return (
    <>
      {onNew ? (
        <EditorTabAction
          htmlType="button"
          aria-label="新建标签页"
          title="新建标签页"
          onClick={() => onNew()}
        >
          <Plus size={18} />
        </EditorTabAction>
      ) : null}
      {showMenu ? (
        <EditorTabMenu
          trigger={['click']}
          placement="bottomRight"
          menu={{
            items: [
              ...(tabs.length
                ? [
                    {
                      type: 'group' as const,
                      label: '已打开的标签页',
                      children: tabs.map((tab) => ({
                        key: `tab:${tab.key}`,
                        label: dirtyTabs?.has(tab.key) ? `${tab.title} · 未保存` : tab.title,
                        title: tab.title
                      }))
                    }
                  ]
                : []),
              ...(onNew
                ? [
                    { key: 'split', label: '新建标签页', icon: <Plus size={16} /> },
                    {
                      key: 'full',
                      label: '在完整视图中打开新标签页',
                      icon: <Maximize2 size={16} />
                    }
                  ]
                : []),
              ...(onNewResource
                ? [
                    { key: 'browser', label: '浏览器' },
                    { key: 'computer', label: 'Computer Use' }
                  ]
                : []),
              ...(onReopen ? [{ key: 'reopen', label: '重新打开已关闭的标签页' }] : []),
              ...(onOpen ? [{ key: 'open', label: '打开文件…' }] : []),
              ...(onClose && active
                ? [{ type: 'divider' as const }, ...tabCloseMenu(allTabs, active)]
                : [])
            ],
            selectedKeys: active ? [`tab:${active}`] : [],
            onClick: ({ key }) =>
              key.startsWith('tab:')
                ? onSelect?.(key.slice(4))
                : key === 'browser' || key === 'computer'
                  ? onNewResource?.(key)
                  : key === 'reopen'
                    ? onReopen?.()
                    : key === 'open'
                      ? onOpen?.()
                      : key.startsWith('close')
                        ? onClose?.(key as TabCloseAction)
                        : onNew?.(key === 'full')
          }}
        >
          <EditorTabAction
            htmlType="button"
            data-workspace-overflow="true"
            aria-label="打开标签页菜单"
            title={
              tabs.length
                ? '更多标签页与操作'
                : onClose
                  ? '标签页操作'
                  : onNew
                    ? '新建或切换标签页'
                    : '切换标签页'
            }
          >
            <ChevronDown size={18} />
          </EditorTabAction>
        </EditorTabMenu>
      ) : null}
    </>
  );
}
