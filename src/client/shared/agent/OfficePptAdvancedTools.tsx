import { Select as AntSelect, Button as TextButton } from '@keeco/components/basic';
import { Disclosure } from '@keeco/components/basic/Disclosure';
import { MultilineInput, TextInput } from '@keeco/components/basic/TextFields';
import { Grid2X2, LayoutTemplate, MessageSquareText } from 'lucide-react';
import { useState } from 'react';
import { createClientCorrelationToken } from '../api/idempotency';
import type { OfficeElement, OfficeSlide } from '../api/office';
import type { OfficeSession } from './useOfficeSession';

export const officeSlideLayoutLabels: Record<string, string> = {
  cover: '封面',
  hero: '主题陈述',
  agenda: '目录',
  bullets: '标题与要点',
  columns: '双栏内容',
  comparison: '对比',
  steps: '步骤',
  timeline: '时间线',
  metrics: '关键指标',
  matrix: '矩阵',
  dashboard: '数据概览',
  section: '章节页',
  quote: '引用',
  table: '数据表',
  end: '结束页'
};

export function OfficePptAdvancedTools({
  session,
  slide,
  element,
  theme
}: {
  session: OfficeSession;
  slide: OfficeSlide;
  element?: OfficeElement;
  pageWidth: number;
  pageHeight: number;
  theme: string;
}) {
  const [notesOpen, setNotesOpen] = useState(false);
  const locked = Boolean(
    session.busy || session.conflict || session.uncertain || session.awaitingRefresh
  );
  const key = `notes:${slide.slideId}`;
  return (
    <>
      <div
        className="office-edit-toolbar office-ppt-layout-tools office-context-actions office-hover-actions"
        aria-label="幻灯片版式与排布"
      >
        <span className="office-ribbon-group">
          <LayoutTemplate size={14} aria-hidden />
          <AntSelect
            aria-label="新建幻灯片版式"
            disabled={locked}
            value=""
            onChange={(selectedValue) =>
              session.apply(`slide:${createClientCorrelationToken()}`, [
                {
                  type: 'insertSlide',
                  afterSlideId: slide.slideId,
                  clientRef: createClientCorrelationToken(),
                  title: '新幻灯片',
                  theme: theme || 'business',
                  layout: selectedValue,
                  bullets: []
                }
              ])
            }
            options={[
              { value: '', label: <>新建幻灯片</> },
              ...Object.entries(officeSlideLayoutLabels).map(([key, label]) => ({
                value: String(key),
                label: <>{label}</>
              }))
            ]}
          />
        </span>
        <TextButton
          autoInsertSpace={false}
          htmlType="button"
          aria-label="演讲者备注"
          title="演讲者备注"
          aria-pressed={notesOpen}
          onClick={() => setNotesOpen(!notesOpen)}
          type="text"
        >
          <MessageSquareText size={14} />
        </TextButton>
      </div>
      {notesOpen ? (
        <label className="office-speaker-notes">
          <span>本页演讲者备注</span>
          <MultilineInput
            aria-label="编辑演讲者备注"
            disabled={locked}
            rows={3}
            value={session.values[key] ?? slide.notes ?? ''}
            onChange={(event) =>
              session.stage(
                key,
                [{ type: 'setNotes', slideId: slide.slideId, text: event.target.value }],
                event.target.value
              )
            }
          />
        </label>
      ) : null}
      {element?.kind === 'table' && element.cells?.length ? (
        <Disclosure className="office-ppt-table-edit">
          <Disclosure.Summary>
            <Grid2X2 size={14} />
            编辑表格内容
          </Disclosure.Summary>
          <div>
            {element.cells.map((cell) => (
              <label key={`${cell.row}:${cell.column}`}>
                <span>
                  {cell.row + 1} 行 {cell.column + 1} 列
                </span>
                <TextInput
                  aria-label={`演示表格 ${cell.row + 1} 行 ${cell.column + 1} 列`}
                  disabled={locked || !cell.editable}
                  defaultValue={cell.text}
                  onBlur={(event) => {
                    if (event.target.value !== cell.text)
                      session.apply(`table-cell:${element.elementId}:${cell.row}:${cell.column}`, [
                        {
                          type: 'setTableCell',
                          elementId: element.elementId,
                          row: cell.row,
                          column: cell.column,
                          text: event.target.value
                        }
                      ]);
                  }}
                />
              </label>
            ))}
          </div>
        </Disclosure>
      ) : null}
    </>
  );
}
