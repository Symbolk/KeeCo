import type { ReactNode } from 'react';
import { Button, Popover, Tooltip } from '@keeco/components/basic';
import { ChoiceInput } from '@keeco/components/basic/SpecialFields';
import {
  ChevronDown,
  FilePlus,
  LayoutTemplate,
  Music,
  Video,
  Link,
  PanelBottom,
  Palette,
  Paintbrush,
  Monitor,
  Layers,
  Play,
  MonitorPlay,
  WandSparkles,
  Timer,
  MousePointer,
  Star,
  MessageSquareText,
  ZoomIn,
  Maximize,
  ArrowRightLeft
} from 'lucide-react';
import { OfficePptTableMenu, OfficePptChartMenu } from './OfficePptInsertMenus';
import { OfficeShapeGallery } from './OfficeShapeGallery';
import { OfficePendingCommand } from './OfficeToolbarChrome';

const transitions = [
  '无切换',
  '淡出淡入',
  '推入',
  '切换',
  '切入',
  '揭开',
  '覆盖',
  '缩放',
  '翻转',
  '库'
];
const animations = {
  进入: ['出现', '百叶窗', '棋盘', '向内溶解', '飞入'],
  强调: ['填充颜色', '字体颜色', '放大/缩小', '线条颜色', '陀螺旋'],
  退出: ['消失', '百叶窗', '棋盘', '向外溶解', '飞出']
};

function EffectGallery({ label, items, tone }: { label: string; items: string[]; tone?: string }) {
  return (
    <div className={`office-ppt-effect-gallery ${tone ?? ''}`} role="group" aria-label={label}>
      <span className="office-ppt-gallery-label">{label}</span>
      {items.slice(0, 3).map((item) => (
        <OfficePendingCommand key={item} label={item} icon={tone ? Star : ArrowRightLeft} />
      ))}
      <Popover
        trigger="click"
        placement="bottomLeft"
        content={
          <div className="office-ppt-effect-options" role="group" aria-label={`${label}效果库`}>
            {items.map((item) => (
              <OfficePendingCommand key={item} label={item} icon={tone ? Star : ArrowRightLeft} />
            ))}
          </div>
        }
      >
        <Button type="text" size="small" aria-label={`更多${label}效果`}>
          <ChevronDown size={12} />
        </Button>
      </Popover>
    </div>
  );
}

function PendingCheck({ label }: { label: string }) {
  return (
    <Tooltip title={`${label} · 此功能暂未接入`}>
      <span className="office-ppt-check" tabIndex={0}>
        <ChoiceInput type="checkbox" disabled>
          {label}
        </ChoiceInput>
      </span>
    </Tooltip>
  );
}

export function OfficePptRibbonPanels({
  active,
  textBoxAction,
  imageAction,
  presentDisabled,
  onPresent,
  notesOpen,
  onNotes
}: {
  active: string;
  textBoxAction?: ReactNode;
  imageAction?: ReactNode;
  presentDisabled: boolean;
  onPresent?: (fromStart: boolean) => void;
  notesOpen: boolean;
  onNotes: () => void;
}) {
  return (
    <div className="office-ppt-tool-row" role="toolbar" aria-label={`${active}工具`}>
      {active === '插入' ? (
        <>
          <OfficePendingCommand label="空白页面" icon={FilePlus} />
          <OfficePendingCommand label="模板页面" icon={LayoutTemplate} />
          <i className="office-toolbar-divider" aria-hidden />
          {textBoxAction}
          <OfficeShapeGallery />
          {imageAction}
          <OfficePendingCommand label="音频" icon={Music} />
          <OfficePendingCommand label="视频" icon={Video} />
          <OfficePptTableMenu />
          <OfficePendingCommand label="链接" icon={Link} />
          <OfficePptChartMenu />
          <OfficePendingCommand label="页脚" icon={PanelBottom} />
        </>
      ) : null}
      {active === '美化' ? (
        <>
          <div className="office-ppt-palette-gallery" role="group" aria-label="配色预览">
            {[
              [
                '#364152',
                '#4485bd',
                '#20a4be',
                '#226f5b',
                '#c54537',
                '#ef9f2e',
                '#ffd63e',
                '#8b40b6'
              ],
              ['#444', '#aaa', '#4987c7', '#bd6851', '#78a0b9', '#f1d83e', '#90b45f', '#7e8a91'],
              [
                '#193c66',
                '#4f76a0',
                '#85acc6',
                '#d0e6eb',
                '#283a75',
                '#4c64ab',
                '#7c8dc0',
                '#b1bbd1'
              ],
              [
                '#886e47',
                '#ccb797',
                '#e3d8bf',
                '#eee7d1',
                '#a15c33',
                '#dc9958',
                '#d2b27b',
                '#a7ac90'
              ]
            ].map((colors, index) => (
              <Tooltip key={index} title="配色 · 此功能暂未接入">
                <span tabIndex={0}>
                  <Button type="text" disabled aria-label={`配色预览 ${index + 1}`}>
                    {colors.map((color, i) => (
                      <i key={i} style={{ background: color }} aria-hidden />
                    ))}
                  </Button>
                </span>
              </Tooltip>
            ))}
          </div>
          <OfficePendingCommand label="更多配色" icon={Palette} />
          <i className="office-toolbar-divider" aria-hidden />
          <OfficePendingCommand label="幻灯片比例" icon={Monitor} />
          <OfficePendingCommand label="设置背景" icon={Paintbrush} />
          <OfficePendingCommand label="母版编辑" icon={LayoutTemplate} />
        </>
      ) : null}
      {active === '切换' ? (
        <>
          <OfficePendingCommand label="预览效果" icon={Play} />
          <EffectGallery label="切换" items={transitions} />
          <OfficePendingCommand label="效果选项" icon={WandSparkles} />
          <OfficePendingCommand label="持续时间" icon={Timer} />
          <OfficePendingCommand label="应用到全部" icon={Layers} />
        </>
      ) : null}
      {active === '动画' ? (
        <>
          <OfficePendingCommand label="预览" icon={Play} />
          {Object.entries(animations).map(([label, items], index) => (
            <EffectGallery
              key={label}
              label={label}
              items={items}
              tone={['is-entrance', 'is-emphasis', 'is-exit'][index]}
            />
          ))}
          <OfficePendingCommand label="动画窗格" icon={Star} />
          <OfficePendingCommand label="批量动画" icon={WandSparkles} />
          <OfficePendingCommand label="动画刷" icon={Paintbrush} />
          <div className="office-ppt-two-row">
            <OfficePendingCommand label="开始方式" icon={MousePointer} />
            <OfficePendingCommand label="持续时间" icon={Timer} />
          </div>
          <div className="office-ppt-two-row">
            <OfficePendingCommand label="延迟" icon={Timer} />
            <OfficePendingCommand label="触发器" icon={MousePointer} />
          </div>
          <PendingCheck label="隐藏全部角标" />
        </>
      ) : null}
      {active === '放映' ? (
        <>
          <Button type="text" disabled={presentDisabled} onClick={() => onPresent?.(true)}>
            <Play size={18} />
            从头演示
          </Button>
          <Button type="text" disabled={presentDisabled} onClick={() => onPresent?.(false)}>
            <MonitorPlay size={18} />
            从当前页演示
          </Button>
        </>
      ) : null}
      {active === '视图' ? (
        <>
          <OfficePendingCommand label="普通视图" icon={Monitor} />
          <OfficePendingCommand label="幻灯片母版" icon={LayoutTemplate} />
          <div className="office-ppt-two-row">
            <PendingCheck label="标尺" />
            <PendingCheck label="参考线" />
          </div>
          <div className="office-ppt-two-row">
            <PendingCheck label="网格线" />
            <PendingCheck label="智能吸附" />
          </div>
          <Button type="text" aria-pressed={notesOpen} onClick={onNotes}>
            <MessageSquareText size={18} />
            备注
          </Button>
          <OfficePendingCommand label="缩放" icon={ZoomIn} />
          <OfficePendingCommand label="适应窗口" icon={Maximize} />
        </>
      ) : null}
    </div>
  );
}
