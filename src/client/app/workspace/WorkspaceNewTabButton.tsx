import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { type TabCloseAction } from './workspaceTabActions';
import { EditorTabAction, EditorTabMenu } from '@keeco/components/advanced';
import { Plus, ChevronDown } from 'lucide-react';
export function WorkspaceNewTabButton({
  onNew,
  tabs = [],
  active,
  onSelect,
  onReopen,
  dirtyTabs,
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
  useInterfaceLanguage();
  return (
    <>
      {onNew ? (
        <EditorTabAction
          htmlType="button"
          aria-label={interfaceCopy('新建标签页')}
          title={interfaceCopy('新建标签页')}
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
                      label: interfaceCopy('已打开的标签页'),
                      children: tabs.map((tab) => ({
                        key: `tab:${tab.key}`,
                        label: dirtyTabs?.has(tab.key)
                          ? interfaceCopy('{{v0}} · 未保存', { v0: tab.title })
                          : tab.title,
                        title: tab.title
                      }))
                    }
                  ]
                : []),
              ...(onReopen
                ? [{ key: 'reopen', label: interfaceCopy('重新打开已关闭的标签页') }]
                : [])
            ],
            selectedKeys: active ? [`tab:${active}`] : [],
            onClick: ({ key }) =>
              key.startsWith('tab:')
                ? onSelect?.(key.slice(4))
                : key === 'reopen'
                  ? onReopen?.()
                  : undefined
          }}
        >
          <EditorTabAction
            htmlType="button"
            data-workspace-overflow="true"
            aria-label={interfaceCopy('打开标签页菜单')}
            title={interfaceCopy('已打开的标签页')}
          >
            <ChevronDown size={18} />
          </EditorTabAction>
        </EditorTabMenu>
      ) : null}
    </>
  );
}
