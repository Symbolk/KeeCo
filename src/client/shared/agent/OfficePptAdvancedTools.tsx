import { useState } from 'react';
import { Grid2X2, LayoutTemplate, MessageSquareText, MoveHorizontal, Table2 } from 'lucide-react';
import type { OfficeElement, OfficeSlide } from '../api/office';
import { createClientCorrelationToken } from '../api/idempotency';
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
  ribbon = '开始',
  element,
  pageWidth,
  pageHeight,
  theme
}: {
  session: OfficeSession;
  slide: OfficeSlide;
  ribbon?: string;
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
        className="office-edit-toolbar office-ppt-layout-tools office-ribbon-panel"
        aria-label="幻灯片版式与排布"
      >
        <span className="office-ribbon-group" hidden={ribbon !== '开始'}>
          <LayoutTemplate size={14} aria-hidden />
          <select
            aria-label="新建幻灯片版式"
            disabled={locked}
            value=""
            onChange={(event) =>
              session.apply(`slide:${createClientCorrelationToken()}`, [
                {
                  type: 'insertSlide',
                  afterSlideId: slide.slideId,
                  clientRef: createClientCorrelationToken(),
                  title: '新幻灯片',
                  theme: theme || 'business',
                  layout: event.target.value,
                  bullets: []
                }
              ])
            }
          >
            <option value="">新建幻灯片</option>
            {Object.entries(officeSlideLayoutLabels).map(([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </select>
        </span>
        <span className="office-ribbon-group" hidden={ribbon !== '插入'}>
          <button
            type="button"
            disabled={locked}
            onClick={() =>
              session.apply(`table:${createClientCorrelationToken()}`, [
                {
                  type: 'insertTable',
                  slideId: slide.slideId,
                  clientRef: createClientCorrelationToken(),
                  rows: 3,
                  columns: 3,
                  xEmu: Math.round(pageWidth * 0.15),
                  yEmu: Math.round(pageHeight * 0.3),
                  cxEmu: Math.round(pageWidth * 0.7),
                  cyEmu: Math.round(pageHeight * 0.4)
                }
              ])
            }
          >
            <Table2 size={14} />
            表格
          </button>
        </span>
        <span className="office-ribbon-group" hidden={ribbon !== '开始'}>
          <MoveHorizontal size={14} aria-hidden />
          <select
            aria-label="对象对齐到页面"
            value=""
            disabled={locked || !element?.transformEditable || Boolean(element?.parentId)}
            onChange={(event) => {
              if (!element) return;
              const command = {
                type: 'setTransform',
                elementId: element.elementId,
                xEmu: element.xEmu ?? 0,
                yEmu: element.yEmu ?? 0,
                cxEmu: element.cxEmu ?? 0,
                cyEmu: element.cyEmu ?? 0
              };
              const action = event.target.value;
              if (action === 'left') command.xEmu = 0;
              if (action === 'center') command.xEmu = Math.round((pageWidth - command.cxEmu) / 2);
              if (action === 'right') command.xEmu = Math.round(pageWidth - command.cxEmu);
              if (action === 'top') command.yEmu = 0;
              if (action === 'middle') command.yEmu = Math.round((pageHeight - command.cyEmu) / 2);
              if (action === 'bottom') command.yEmu = Math.round(pageHeight - command.cyEmu);
              session.apply(`position:${element.elementId}`, [command]);
            }}
          >
            <option value="">对齐到页面</option>
            <option value="left">左对齐</option>
            <option value="center">水平居中</option>
            <option value="right">右对齐</option>
            <option value="top">顶部对齐</option>
            <option value="middle">垂直居中</option>
            <option value="bottom">底部对齐</option>
          </select>
        </span>
        <button type="button" aria-pressed={notesOpen} onClick={() => setNotesOpen(!notesOpen)}>
          <MessageSquareText size={14} />
          演讲者备注
        </button>
      </div>
      {notesOpen ? (
        <label className="office-speaker-notes">
          <span>本页演讲者备注</span>
          <textarea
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
        <details className="office-ppt-table-edit">
          <summary>
            <Grid2X2 size={14} />
            编辑表格内容
          </summary>
          <div>
            {element.cells.map((cell) => (
              <label key={`${cell.row}:${cell.column}`}>
                <span>
                  {cell.row + 1} 行 {cell.column + 1} 列
                </span>
                <input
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
        </details>
      ) : null}
    </>
  );
}
