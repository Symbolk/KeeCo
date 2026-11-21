import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { Fragment, type ReactNode } from 'react';
import { Button, Popover, Select } from '@keeco/components/basic';
import {
  Bold,
  ChevronDown,
  Highlighter,
  Italic,
  Strikethrough,
  Subscript,
  Superscript,
  Type,
  Underline,
  ALargeSmall,
  AArrowUp,
  AArrowDown,
  Baseline,
  MoreHorizontal
} from 'lucide-react';
import { useOfficePptToolbarWidth, useOfficePptCompactToolbar } from './OfficePptToolbarLayout';
import { OfficePendingCommand } from './OfficeToolbarChrome';
import { OfficeToolbarPopover } from './OfficeToolbarPopover';

/** The same document-bound font actions are shared by both toolbar modes. */
export function OfficePptFontTools({
  fontName,
  fontAction,
  sizeAction,
  sizeStepActions,
  styleActions,
  spacingAction,
  highlightAction,
  colorAction
}: {
  fontName?: string;
  fontAction?: ReactNode;
  sizeAction?: ReactNode;
  sizeStepActions?: ReactNode;
  styleActions?: ReactNode[];
  spacingAction?: ReactNode;
  highlightAction?: ReactNode;
  colorAction?: ReactNode;
}) {
  useInterfaceLanguage();
  const width = useOfficePptToolbarWidth();
  const compact = useOfficePptCompactToolbar();
  const font = fontAction ?? (
    <Select
      size="small"
      aria-label={interfaceCopy('幻灯片字体')}
      placeholder={interfaceCopy('字体')}
      title={interfaceCopy('字体 · 此功能暂未接入')}
      disabled
      value={fontName}
      options={fontName ? [{ value: fontName, label: fontName }] : []}
    />
  );
  const size = sizeAction ?? (
    <Select
      size="small"
      data-control="font-size"
      aria-label={interfaceCopy('字号')}
      placeholder={interfaceCopy('字号')}
      disabled
      options={[]}
    />
  );
  const sizes = sizeStepActions ?? (
    <>
      <OfficePendingCommand
        label={interfaceCopy('增大字号')}
        icon={AArrowUp}
        reason={interfaceCopy('请先选中可编辑文字对象')}
        compact
      />
      <OfficePendingCommand
        label={interfaceCopy('减小字号')}
        icon={AArrowDown}
        reason={interfaceCopy('请先选中可编辑文字对象')}
        compact
      />
    </>
  );
  const styles = [
    {
      key: 'bold',
      node: styleActions?.[0] ?? (
        <OfficePendingCommand
          label={interfaceCopy('加粗')}
          icon={Bold}
          reason={interfaceCopy('请先选中可编辑文字对象')}
          compact
        />
      )
    },
    {
      key: 'italic',
      node: styleActions?.[1] ?? (
        <OfficePendingCommand
          label={interfaceCopy('斜体')}
          icon={Italic}
          reason={interfaceCopy('请先选中可编辑文字对象')}
          compact
        />
      )
    },
    {
      key: 'underline',
      node: styleActions?.[2] ?? (
        <OfficePendingCommand
          label={interfaceCopy('下划线')}
          icon={Underline}
          reason={interfaceCopy('请先选中可编辑文字对象')}
          compact
        />
      )
    },
    {
      key: 'strike',
      node: styleActions?.[3] ?? (
        <OfficePendingCommand
          label={interfaceCopy('删除线')}
          icon={Strikethrough}
          reason={interfaceCopy('请先选中可编辑文字对象')}
          compact
        />
      )
    },
    {
      key: 'super',
      node: styleActions?.[4] ?? (
        <OfficePendingCommand
          label={interfaceCopy('上标')}
          icon={Superscript}
          reason={interfaceCopy('请先选中可编辑文字对象')}
          compact
        />
      )
    },
    {
      key: 'sub',
      node: styleActions?.[5] ?? (
        <OfficePendingCommand
          label={interfaceCopy('下标')}
          icon={Subscript}
          reason={interfaceCopy('请先选中可编辑文字对象')}
          compact
        />
      )
    },
    {
      key: 'spacing',
      node: spacingAction ?? (
        <OfficePendingCommand
          label={interfaceCopy('字符间距')}
          icon={ALargeSmall}
          reason={interfaceCopy('请先选中可编辑文字对象')}
          compact
        />
      )
    },
    {
      key: 'highlight',
      node: highlightAction ?? (
        <OfficePendingCommand
          label={interfaceCopy('文本高亮颜色')}
          icon={Highlighter}
          reason={interfaceCopy('请先选中可编辑文字对象')}
          compact
        />
      )
    },
    {
      key: 'color',
      node: colorAction ?? (
        <OfficePendingCommand
          label={interfaceCopy('文字颜色')}
          icon={Baseline}
          reason={interfaceCopy('请先选中可编辑文字对象')}
          compact
        />
      )
    }
  ];
  const nodes = (items: typeof styles) =>
    items.map((item) => <Fragment key={item.key}>{item.node}</Fragment>);
  if (compact) {
    const visible = new Set([
      'bold',
      ...(width >= 720 ? ['color'] : []),
      ...(width >= 980 ? ['super', 'sub', 'spacing'] : [])
    ]);
    return (
      <div
        className="office-ppt-compact-font"
        role="group"
        aria-label={interfaceCopy('幻灯片字体工具')}
      >
        {font}
        {size}
        {width >= 900 ? sizes : null}
        {nodes(styles.filter((item) => visible.has(item.key)))}
        <OfficeToolbarPopover
          trigger={(open) => (
            <Button
              type="text"
              aria-label={interfaceCopy('更多字体格式')}
              aria-expanded={open}
              title={interfaceCopy('更多字体格式')}
              onMouseDown={(event) => event.preventDefault()}
            >
              <MoreHorizontal size={15} />
            </Button>
          )}
        >
          {' '}
          <div
            className="office-ppt-compact-font-overflow"
            role="group"
            aria-label={interfaceCopy('更多字体格式')}
          >
            {width < 900 ? sizes : null}
            {nodes(styles.filter((item) => !visible.has(item.key)))}
          </div>
        </OfficeToolbarPopover>
      </div>
    );
  }
  const content = (
    <div className="office-ppt-font-menu" role="group" aria-label={interfaceCopy('幻灯片字体工具')}>
      <div className="office-ppt-font-settings">
        {font}
        {size}
        {sizes}
      </div>
      <div className="office-ppt-font-styles">{nodes(styles)}</div>
    </div>
  );
  if (width >= 980) return <div className="office-ppt-expanded-group">{content}</div>;
  return (
    <Popover trigger="click" placement="bottomLeft" content={content}>
      <Button
        type="text"
        className="office-ppt-command"
        aria-label={interfaceCopy('字体')}
        onMouseDown={(event) => event.preventDefault()}
      >
        <Type size={18} />
        <span>{interfaceCopy('字体')}</span>
        <ChevronDown className="office-ppt-command-arrow" size={10} />
      </Button>
    </Popover>
  );
}
