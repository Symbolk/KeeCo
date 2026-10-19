import { Select as AntSelect, Button as TextButton, Popover } from '@keeco/components/basic';
import { Disclosure } from '@keeco/components/basic/Disclosure';
import { MultilineInput, TextInput } from '@keeco/components/basic/TextFields';
import {
  Plus,
  Grid2X2,
  PanelBottom,
  ChevronDown,
  Search,
  PaintRoller,
  Eraser,
  LayoutTemplate,
  Printer,
  WandSparkles,
  Link,
  Music,
  Video
} from 'lucide-react';
import {
  OfficePptToolbarModeMenu,
  OfficePptToolbarRestore,
  OfficePptCompactTools,
  type OfficePptToolbarMode
} from './OfficePptToolbarMode';
import { OfficePptToolbarFrame, OfficePptStandaloneInsert } from './OfficePptToolbarLayout';
import { OfficeToolbarTabs, OfficePendingCommand } from './OfficeToolbarChrome';
import { OfficePptRibbonPanels } from './OfficePptRibbonPanels';
import { OfficePptTableMenu, OfficePptChartMenu } from './OfficePptInsertMenus';
import { OfficeShapeGallery } from './OfficeShapeGallery';
import { OfficePptFontTools } from './OfficePptFontTools';
import {
  OfficePptParagraphTools,
  OfficePptDrawingTools,
  OfficePptPageSettings
} from './OfficePptStartMenus';
import { useState, type ReactNode } from 'react';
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
  theme,
  leadingActions,
  insertActions,
  imageAction,
  textBoxAction,
  fontTools,
  alignmentActions,
  fillAction,
  onPresent,
  toolbarContainer
}: {
  session: OfficeSession;
  slide: OfficeSlide;
  element?: OfficeElement;
  pageWidth: number;
  pageHeight: number;
  theme: string;
  leadingActions?: ReactNode;
  insertActions?: ReactNode;
  imageAction?: ReactNode;
  textBoxAction?: ReactNode;
  fontTools?: ReactNode;
  alignmentActions?: ReactNode;
  fillAction?: ReactNode;
  onPresent?: (fromStart: boolean) => void;
  toolbarContainer?: HTMLElement | null;
}) {
  const [activeTab, setActiveTab] = useState('开始');
  const [notesOpen, setNotesOpen] = useState(false);
  const [toolbarHidden, setToolbarHidden] = useState(false);
  const [toolbarMode, setToolbarMode] = useState<OfficePptToolbarMode>('professional');
  const locked = Boolean(
    session.busy || session.conflict || session.uncertain || session.awaitingRefresh
  );
  const key = `notes:${slide.slideId}`;
  const insertContent = (
    <div className="office-ppt-insert-menu">
      {textBoxAction ?? insertActions}
      <OfficeShapeGallery inline />
      {imageAction}
      <OfficePendingCommand label="音频" icon={Music} />
      <OfficePendingCommand label="视频" icon={Video} />
      <OfficePptTableMenu inline />
      <OfficePendingCommand label="链接" icon={Link} />
      <OfficePendingCommand label="页脚" icon={PanelBottom} />
      <OfficePptChartMenu inline />
    </div>
  );
  return (
    <>
      <OfficePptToolbarFrame
        hidden={toolbarHidden}
        compact={toolbarMode === 'compact'}
        container={toolbarContainer}
      >
        {toolbarHidden ? (
          <OfficePptToolbarRestore onRestore={() => setToolbarHidden(false)} />
        ) : toolbarMode === 'compact' ? (
          <OfficePptCompactTools
            leadingActions={leadingActions}
            insertContent={insertContent}
            fontTools={fontTools}
            alignmentActions={alignmentActions}
            fillAction={fillAction}
            presentDisabled={locked || Boolean(session.dirty) || !onPresent}
            onPresent={onPresent}
          />
        ) : (
          <OfficeToolbarTabs
            tabs={['开始', '插入', '美化', '切换', '动画', '放映', '视图']}
            active={activeTab}
            onChange={setActiveTab}
            label="PPT 工具栏"
          >
            {activeTab === '开始' && !toolbarHidden ? (
              <div
                className="office-ppt-start-toolbar"
                role="toolbar"
                aria-label="幻灯片版式与排布"
              >
                <div className="office-ppt-history-tools">
                  {leadingActions}
                  <OfficePendingCommand label="格式刷" icon={PaintRoller} compact />
                  <OfficePendingCommand label="清除格式" icon={Eraser} compact />
                </div>
                <Popover trigger="click" placement="bottomLeft" content={insertContent}>
                  <TextButton type="text" className="office-ppt-command" aria-label="幻灯片插入">
                    <Plus size={18} />
                    <span>插入</span>
                    <ChevronDown className="office-ppt-command-arrow" size={10} />
                  </TextButton>
                </Popover>
                <OfficePptStandaloneInsert>
                  {textBoxAction}
                  <OfficeShapeGallery />
                </OfficePptStandaloneInsert>
                {!toolbarHidden ? (fontTools ?? <OfficePptFontTools />) : null}
                {!toolbarHidden ? (
                  <OfficePptParagraphTools alignmentActions={alignmentActions} />
                ) : null}
                {!toolbarHidden ? <OfficePptDrawingTools fillAction={fillAction} /> : null}
                <OfficePendingCommand label="动画" icon={WandSparkles} />
                {!toolbarHidden ? <OfficePptPageSettings /> : null}
                <OfficePendingCommand label="打印" icon={Printer} />
              </div>
            ) : null}
            {activeTab !== '开始' && !toolbarHidden ? (
              <OfficePptRibbonPanels
                active={activeTab}
                textBoxAction={textBoxAction}
                imageAction={imageAction}
                presentDisabled={locked || Boolean(session.dirty) || !onPresent}
                onPresent={onPresent}
                notesOpen={notesOpen}
                onNotes={() => setNotesOpen(!notesOpen)}
              />
            ) : null}
          </OfficeToolbarTabs>
        )}
        {!toolbarHidden ? (
          <div className="office-ppt-toolbar-quick">
            <OfficePendingCommand label="查找和替换" icon={Search} compact />
            <OfficePptToolbarModeMenu
              mode={toolbarMode}
              onChange={setToolbarMode}
              onHide={() => setToolbarHidden(true)}
            />
          </div>
        ) : null}
      </OfficePptToolbarFrame>
      <div className="office-ppt-page-actions">
        <span className="office-ribbon-group">
          <LayoutTemplate size={14} aria-hidden />
          <AntSelect
            aria-label="新建幻灯片版式"
            size="small"
            variant="borderless"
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
