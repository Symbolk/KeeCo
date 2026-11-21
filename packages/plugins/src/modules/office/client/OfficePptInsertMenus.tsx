import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { useRef, useState } from 'react';
import { Button, Dropdown, Popover, Tooltip } from '@keeco/components/basic';
import { ChartColumn, ChevronDown, Grid2X2, Table2, Type, ArrowDownAZ } from 'lucide-react';
import { OfficePendingCommand } from './OfficeToolbarChrome';

export function OfficePptTextBoxTools({
  disabled,
  onInsert
}: {
  disabled: boolean;
  onInsert: () => void;
}) {
  useInterfaceLanguage();
  const [open, setOpen] = useState(false);
  return (
    <div className="office-ppt-textbox-split">
      <Button
        type="text"
        disabled={disabled}
        aria-label={interfaceCopy('插入文本框')}
        title={interfaceCopy('插入文本框')}
        onClick={onInsert}
      >
        <Type size={18} aria-hidden />
        <span>{interfaceCopy('文本框')}</span>
      </Button>
      <Popover
        destroyOnHidden
        trigger="click"
        placement="bottomLeft"
        open={open}
        onOpenChange={setOpen}
        content={
          <div
            className="office-ppt-settings-menu"
            role="group"
            aria-label={interfaceCopy('文本框方向')}
          >
            <Button
              type="text"
              disabled={disabled}
              onClick={() => {
                onInsert();
                setOpen(false);
              }}
            >
              <Type size={15} aria-hidden />
              {interfaceCopy('横排文本框')}
            </Button>
            <OfficePendingCommand label={interfaceCopy('竖排文本框')} icon={ArrowDownAZ} />
          </div>
        }
      >
        <Button
          type="text"
          size="small"
          className="office-ppt-split-arrow"
          aria-label={interfaceCopy('文本框更多选项')}
          aria-expanded={open}
          onMouseDown={(event) => event.preventDefault()}
        >
          <ChevronDown size={10} aria-hidden />
        </Button>
      </Popover>
    </div>
  );
}

const chartTypes = [
  ['柱状图', ['簇状柱状图', '堆积柱状图', '百分比堆积柱状图']],
  [
    '折线图',
    [
      '折线图',
      '堆积折线图',
      '百分比堆积折线图',
      '带数据标记的折线图',
      '带数据标记的堆积折线图',
      '带数据标记的百分比堆积折线图'
    ]
  ],
  ['条形图', ['簇状条形图', '堆积条形图', '百分比堆积条形图']],
  ['饼图', ['饼图', '子母饼图', '复合饼图', '圆环图']],
  ['面积图', ['面积图', '堆积面积图', '百分比堆积面积图']],
  ['雷达图', ['雷达图', '带数据标记的雷达图', '填充雷达图']]
] as const;

export function OfficePptChartMenu({ inline = false }: { inline?: boolean }) {
  useInterfaceLanguage();
  const [open, setOpen] = useState(false);
  return (
    <Dropdown
      trigger={['click']}
      placement="bottomLeft"
      open={open}
      onOpenChange={setOpen}
      menu={{
        items: chartTypes.map(([label, types]) => ({
          key: label,
          label: interfaceCopy(label),
          popupClassName: 'office-ppt-chart-submenu',
          children: types.map((name) => ({
            key: `${label}:${name}`,
            label: interfaceCopy(name),
            title: interfaceCopy('{{v0}} · 此功能暂未接入', { v0: interfaceCopy(name) }),
            disabled: true
          }))
        }))
      }}
    >
      <Button
        type="text"
        className={inline ? 'office-ppt-insert-inline' : 'office-ppt-command'}
        aria-label={interfaceCopy('图表')}
        aria-expanded={open}
        onMouseDown={(event) => event.preventDefault()}
      >
        <ChartColumn size={inline ? 15 : 18} aria-hidden />
        <span>{interfaceCopy('图表')}</span>
        <ChevronDown
          className={inline ? undefined : 'office-ppt-command-arrow'}
          size={10}
          aria-hidden
        />
      </Button>
    </Dropdown>
  );
}

export function OfficePptTableMenu({ inline = false }: { inline?: boolean }) {
  useInterfaceLanguage();
  const [open, setOpen] = useState(false);
  const [preview, setPreview] = useState<number>();
  const trigger = useRef<HTMLButtonElement>(null);
  const row = preview === undefined ? 0 : Math.floor(preview / 10) + 1;
  const column = preview === undefined ? 0 : (preview % 10) + 1;
  return (
    <Popover
      destroyOnHidden
      trigger="click"
      placement="bottomLeft"
      open={open}
      onOpenChange={(value) => {
        setOpen(value);
        setPreview(undefined);
      }}
      content={
        <div
          className="office-ppt-table-menu"
          role="group"
          aria-label={interfaceCopy('插入表格选项')}
          onKeyDownCapture={(event) => {
            if (event.key !== 'Escape') return;
            event.preventDefault();
            setOpen(false);
            trigger.current?.focus();
          }}
        >
          <div className="office-ppt-table-label" aria-live="polite">
            {preview === undefined
              ? interfaceCopy('插入表格')
              : interfaceCopy('{{v0}} 列 × {{v1}} 行', { v0: column, v1: row })}
          </div>
          <Tooltip title={interfaceCopy('插入表格 · 此功能暂未接入')}>
            <div
              className="office-ppt-table-size-grid"
              role="group"
              aria-label={interfaceCopy('表格大小预览')}
              onMouseLeave={() => setPreview(undefined)}
            >
              {Array.from({ length: 80 }, (_, index) => (
                <span
                  key={index}
                  tabIndex={(preview ?? 0) === index ? 0 : -1}
                  aria-label={interfaceCopy('{{v0}} 列 {{v1}} 行 · 此功能暂未接入', {
                    v0: (index % 10) + 1,
                    v1: Math.floor(index / 10) + 1
                  })}
                  className={
                    Math.floor(index / 10) < row && index % 10 < column ? 'is-previewed' : ''
                  }
                  onMouseEnter={() => setPreview(index)}
                  onFocus={() => setPreview(index)}
                  onKeyDown={(event) => {
                    const next =
                      event.key === 'ArrowRight'
                        ? Math.min(index + 1, 79)
                        : event.key === 'ArrowLeft'
                          ? Math.max(index - 1, 0)
                          : event.key === 'ArrowDown'
                            ? Math.min(index + 10, 79)
                            : event.key === 'ArrowUp'
                              ? Math.max(index - 10, 0)
                              : event.key === 'Home'
                                ? 0
                                : event.key === 'End'
                                  ? 79
                                  : undefined;
                    if (next === undefined) return;
                    event.preventDefault();
                    (
                      event.currentTarget.parentElement?.children.item(next) as HTMLElement | null
                    )?.focus();
                  }}
                >
                  <Button
                    htmlType="button"
                    disabled
                    aria-label={interfaceCopy('{{v0}} 列 {{v1}} 行', {
                      v0: (index % 10) + 1,
                      v1: Math.floor(index / 10) + 1
                    })}
                  />
                </span>
              ))}
            </div>
          </Tooltip>
          <OfficePendingCommand label={interfaceCopy('自定义行列数')} icon={Grid2X2} />
        </div>
      }
    >
      <Button
        ref={trigger}
        type="text"
        className={inline ? 'office-ppt-insert-inline' : 'office-ppt-command'}
        aria-label={interfaceCopy('表格')}
        aria-expanded={open}
        onMouseDown={(event) => event.preventDefault()}
      >
        <Table2 size={inline ? 15 : 18} aria-hidden />
        <span>{interfaceCopy('表格')}</span>
        <ChevronDown
          className={inline ? undefined : 'office-ppt-command-arrow'}
          size={10}
          aria-hidden
        />
      </Button>
    </Popover>
  );
}
