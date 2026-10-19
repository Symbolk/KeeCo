import type { ReactNode } from 'react';
import { Button } from '@keeco/components/basic';
import {
  AlignLeft,
  AlignCenter,
  AlignRight,
  AlignJustify,
  AlignVerticalJustifyCenter,
  ChevronDown,
  IndentIncrease,
  List,
  ListOrdered,
  ListStart,
  WrapText
} from 'lucide-react';
import { OfficePendingCommand } from './OfficeToolbarChrome';
import { OfficeToolbarPopover } from './OfficeToolbarPopover';

/** Single-row paragraph controls, shared between the bar and its overflow panel. */
export function OfficePptCompactParagraphTools({
  alignmentActions
}: {
  alignmentActions?: ReactNode;
}) {
  return (
    <div className="office-ppt-compact-paragraph" role="group" aria-label="幻灯片段落工具">
      <OfficePendingCommand label="项目符号" icon={List} compact dropdown />
      <OfficePendingCommand label="数字编号" icon={ListOrdered} compact dropdown />
      <OfficeToolbarPopover
        placement="bottomLeft"
        trigger={(open) => (
          <Button
            type="text"
            aria-label="水平对齐"
            aria-expanded={open}
            title="水平对齐"
            onMouseDown={(event) => event.preventDefault()}
          >
            <AlignLeft size={15} />
            <ChevronDown size={10} />
          </Button>
        )}
      >
        <div className="office-ppt-compact-alignment" role="group" aria-label="水平对齐选项">
          {alignmentActions ?? (
            <>
              <OfficePendingCommand
                label="左对齐"
                icon={AlignLeft}
                compact
                reason="请先选中可编辑文字对象"
              />
              <OfficePendingCommand
                label="居中对齐"
                icon={AlignCenter}
                compact
                reason="请先选中可编辑文字对象"
              />
              <OfficePendingCommand
                label="右对齐"
                icon={AlignRight}
                compact
                reason="请先选中可编辑文字对象"
              />
            </>
          )}
          <OfficePendingCommand label="两端对齐" icon={AlignJustify} compact />
          <OfficePendingCommand label="分散对齐" icon={ListStart} compact />
        </div>
      </OfficeToolbarPopover>
      <OfficePendingCommand label="缩进" icon={IndentIncrease} compact dropdown />
      <OfficePendingCommand label="行间距" icon={WrapText} compact dropdown />
      <OfficePendingCommand label="垂直对齐" icon={AlignVerticalJustifyCenter} compact dropdown />
    </div>
  );
}
