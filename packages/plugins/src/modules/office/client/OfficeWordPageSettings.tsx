import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { useState } from 'react';
import { Button, Checkbox, InputNumber, Modal, Segmented, Select } from '@keeco/components/basic';
import type { OfficeInspectResult } from '@keeco/shared/api/types/office';
import type { OfficeSession } from './useOfficeSession';
import './OfficeWordPageSettings.css';

type Layout = OfficeInspectResult['pageLayout'];
type Unit = '磅' | '英寸' | '厘米' | '毫米';
type Measure = 'top' | 'bottom' | 'left' | 'right' | 'width' | 'height' | 'header' | 'footer';
const centimeters: Record<Unit, number> = { 磅: 2.54 / 72, 英寸: 2.54, 厘米: 1, 毫米: 0.1 };
// Labels, order and displayed dimensions observed in the reference's paper settings.
const papers = [
  ['A4', 21, 29.7],
  ['6号信封', 12, 23],
  ['7号信封', 16.2, 22.9],
  ['9号信封', 22.9, 32.4],
  ['A3', 29.7, 41.99],
  ['8开', 26, 36.8],
  ['16开', 18.4, 26],
  ['大16开', 21, 28.5],
  ['32开', 13, 18.4],
  ['大32开', 14, 20.3],
  ['3号信封', 12.5, 17.6],
  ['5号信封', 11, 22]
] as const;
const ptToCm = (value: number | undefined, fallback: number) =>
  value === undefined ? fallback : value * centimeters.磅;

function paperForLayout(layout: Layout): string {
  if (layout?.widthPt === undefined || layout.heightPt === undefined)
    return layout?.pageSize === 'Letter' ? 'Letter' : 'A4';
  const dimensions = [layout.widthPt, layout.heightPt].sort((a, b) => a - b);
  // DOCX stores dimensions in twentieths of a point. Match that precision,
  // rather than snapping nearby custom dimensions to a named paper size.
  const presets: ReadonlyArray<readonly [string, number, number]> = [
    ...papers,
    ['Letter', 21.59, 27.94]
  ];
  return (
    presets.find(
      ([, width, height]) =>
        Math.abs(dimensions[0] - width / centimeters.磅) <= 0.05 &&
        Math.abs(dimensions[1] - height / centimeters.磅) <= 0.05
    )?.[0] ?? '自定义'
  );
}

/** Page size, orientation and margins map onto the kernel's setPageLayout command. */
export function OfficeWordPageSettings({
  layout,
  session,
  onClose
}: {
  layout?: Layout;
  session?: OfficeSession;
  onClose: () => void;
}) {
  useInterfaceLanguage();
  const [tab, setTab] = useState('页边距');
  const [values, setValues] = useState<Record<Measure, number>>({
    top: ptToCm(layout?.marginTopPt, 2.54),
    bottom: ptToCm(layout?.marginBottomPt, 2.54),
    left: ptToCm(layout?.marginLeftPt, 3.18),
    right: ptToCm(layout?.marginRightPt, 3.18),
    width: ptToCm(layout?.widthPt, 21),
    height: ptToCm(layout?.heightPt, 29.7),
    header: 1.5,
    footer: 1.75
  });
  const [units, setUnits] = useState<Partial<Record<Measure, Unit>>>({});
  const [paper, setPaper] = useState(() => paperForLayout(layout));
  const [orientation, setOrientation] = useState(layout?.orientation || 'portrait');
  const [section, setSection] = useState('新建页');
  const [differentOddEven, setDifferentOddEven] = useState(false);
  const [differentFirst, setDifferentFirst] = useState(false);
  const [columns, setColumns] = useState(layout?.columns ?? 1);
  const [scope, setScope] = useState('整篇文档');
  const select = (
    label: string,
    value: string,
    options: readonly string[],
    onChange: (value: string) => void
  ) => (
    <label className="office-page-settings-select">
      <span>{label}</span>
      <Select
        aria-label={label}
        size="small"
        value={value}
        options={options.map((item) => ({ value: item, label: interfaceCopy(item) }))}
        onChange={onChange}
      />
    </label>
  );
  const measure = (key: Measure, label: string) => {
    const unit = units[key] || '厘米';
    return (
      <div className="office-page-settings-measure">
        <label>
          <span>{label}</span>
          <InputNumber
            size="small"
            aria-label={label}
            min={key === 'width' || key === 'height' ? 0.1 : 0}
            max={
              key === 'top' || key === 'bottom' || key === 'left' || key === 'right'
                ? 288 * centimeters[unit]
                : undefined
            }
            step={0.1}
            precision={2}
            value={values[key] / centimeters[unit]}
            onChange={(value) => {
              if (value === null) return;
              setValues((previous) => ({ ...previous, [key]: value * centimeters[unit] }));
              if (key === 'width' || key === 'height') setPaper('自定义');
            }}
          />
        </label>
        <Select
          size="small"
          aria-label={interfaceCopy('{{v0}}单位', { v0: label })}
          value={unit}
          options={Object.keys(centimeters).map((value) => ({
            value,
            label: interfaceCopy(value)
          }))}
          onChange={(value: Unit) => setUnits((previous) => ({ ...previous, [key]: value }))}
        />
      </div>
    );
  };
  // A synthetic page silhouette, not a render of the user's document.
  const previewWidth = Math.max(1, values.width),
    previewHeight = Math.max(1, values.height);
  const left = Math.min(values.left, previewWidth / 2),
    right = Math.min(values.right, previewWidth / 2);
  const top = Math.min(values.top, previewHeight / 2),
    bottom = Math.min(values.bottom, previewHeight / 2);
  const textWidth = Math.max(0, previewWidth - left - right),
    textHeight = Math.max(0, previewHeight - top - bottom);
  return (
    <Modal
      title={interfaceCopy('页面设置')}
      open
      centered
      overlaySize="compact"
      onCancel={onClose}
      destroyOnHidden
      footer={
        <>
          <Button type="text" onClick={onClose}>
            {interfaceCopy('取消')}
          </Button>
          <Button
            type="text"
            disabled={!session}
            title={session ? undefined : interfaceCopy('请先打开可编辑文档')}
            onClick={() => {
              if (!session) return;
              const pageSize = paper === 'A4' || paper === 'Letter' ? paper : undefined;
              // Presets outside A4/Letter, and custom dimensions, reach the engine as points.
              const dimensions = pageSize
                ? {}
                : {
                    widthPt: values.width / centimeters.磅,
                    heightPt: values.height / centimeters.磅
                  };
              void session.run('transact', {
                commands: [
                  {
                    type: 'setPageLayout',
                    pageLayout: {
                      ...(pageSize ? { pageSize } : dimensions),
                      orientation,
                      marginTopPt: values.top / centimeters.磅,
                      marginBottomPt: values.bottom / centimeters.磅,
                      marginLeftPt: values.left / centimeters.磅,
                      marginRightPt: values.right / centimeters.磅,
                      columns
                    }
                  }
                ]
              });
              onClose();
            }}
          >
            {interfaceCopy('确定')}
          </Button>
        </>
      }
    >
      <div className="office-page-settings">
        <div className="office-page-settings-tabs">
          <Segmented
            aria-label={interfaceCopy('页面设置分类')}
            size="small"
            value={tab}
            options={['页边距', '纸张', '布局'].map((value) => ({
              value,
              label: interfaceCopy(value)
            }))}
            onChange={setTab}
          />
        </div>
        <div className="office-page-settings-body">
          <div
            className="office-page-settings-controls"
            role="region"
            aria-label={interfaceCopy(tab)}
          >
            {tab === '页边距' ? (
              <>
                {measure('top', interfaceCopy('上'))}
                {measure('bottom', interfaceCopy('下'))}
                {measure('left', interfaceCopy('左'))}
                {measure('right', interfaceCopy('右'))}
              </>
            ) : null}
            {tab === '纸张' ? (
              <>
                <fieldset>
                  <legend>{interfaceCopy('纸张设置')}</legend>
                  {select(
                    interfaceCopy('纸张大小'),
                    paper,
                    [...new Set([...papers.map(([label]) => label), paper, '自定义'])],
                    (value) => {
                      setPaper(value);
                      const preset = papers.find(([label]) => label === value);
                      if (preset)
                        setValues((previous) => ({
                          ...previous,
                          width: preset[orientation === 'portrait' ? 1 : 2],
                          height: preset[orientation === 'portrait' ? 2 : 1]
                        }));
                    }
                  )}
                  {measure('width', interfaceCopy('宽度'))}
                  {measure('height', interfaceCopy('高度'))}
                </fieldset>
                <fieldset>
                  <legend>{interfaceCopy('纸张方向')}</legend>
                  <div
                    className="office-page-settings-orientations"
                    role="group"
                    aria-label={interfaceCopy('纸张方向')}
                  >
                    {(['portrait', 'landscape'] as const).map((value) => (
                      <Button
                        key={value}
                        type="text"
                        aria-label={
                          value === 'portrait' ? interfaceCopy('纵向') : interfaceCopy('横向')
                        }
                        aria-pressed={orientation === value}
                        onClick={() => {
                          if (value !== orientation)
                            setValues((previous) => ({
                              ...previous,
                              width: previous.height,
                              height: previous.width
                            }));
                          setOrientation(value);
                        }}
                      >
                        <svg aria-hidden viewBox="0 0 60 52" width="54" height="48">
                          <rect
                            x={value === 'portrait' ? 14 : 5}
                            y={value === 'portrait' ? 3 : 10}
                            width={value === 'portrait' ? 32 : 50}
                            height={value === 'portrait' ? 46 : 32}
                            rx="1"
                            fill="none"
                            stroke="currentColor"
                          />
                          {[0, 1, 2, 3, 4].map((row) => (
                            <path
                              key={row}
                              d={`M ${value === 'portrait' ? 20 : 11} ${17 + row * 4} h ${value === 'portrait' ? 20 : 38}`}
                              stroke="currentColor"
                              opacity=".45"
                            />
                          ))}
                        </svg>
                        <span>
                          {value === 'portrait' ? interfaceCopy('纵向') : interfaceCopy('横向')}
                        </span>
                      </Button>
                    ))}
                  </div>
                </fieldset>
              </>
            ) : null}
            {tab === '布局' ? (
              <>
                <fieldset>
                  <legend>{interfaceCopy('节')}</legend>
                  {select(
                    interfaceCopy('节的起始位置'),
                    section,
                    ['接续本页', '新建页', '新建栏', '偶数页', '奇数页'],
                    setSection
                  )}
                </fieldset>
                <fieldset>
                  <legend>{interfaceCopy('分栏')}</legend>
                  {select(interfaceCopy('栏数'), String(columns), ['1', '2', '3', '4'], (value) =>
                    setColumns(Number(value))
                  )}
                </fieldset>
                <fieldset>
                  <legend>{interfaceCopy('页眉和页脚')}</legend>
                  <Checkbox
                    checked={differentOddEven}
                    onChange={(event) => setDifferentOddEven(event.target.checked)}
                  >
                    {interfaceCopy('奇偶页不同')}
                  </Checkbox>
                  <Checkbox
                    checked={differentFirst}
                    onChange={(event) => setDifferentFirst(event.target.checked)}
                  >
                    {interfaceCopy('首页不同')}
                  </Checkbox>
                  <div className="office-page-settings-edge-label">{interfaceCopy('距边缘')}</div>
                  {measure('header', interfaceCopy('页眉'))}
                  {measure('footer', interfaceCopy('页脚'))}
                </fieldset>
              </>
            ) : null}
          </div>
          <div
            className="office-page-settings-preview"
            role="img"
            aria-label={interfaceCopy('页面示意预览')}
          >
            <svg
              viewBox={`0 0 ${previewWidth} ${previewHeight}`}
              style={{ aspectRatio: `${previewWidth} / ${previewHeight}` }}
              aria-hidden
            >
              <rect
                x=".1"
                y=".1"
                width={previewWidth - 0.2}
                height={previewHeight - 0.2}
                fill="white"
                stroke="#b9c0cb"
                strokeWidth=".1"
              />
              {Array.from({ length: 24 }, (_, row) => (
                <line
                  key={row}
                  x1={left}
                  x2={left + textWidth * (row % 5 === 4 ? 0.65 : 1)}
                  y1={top + (textHeight * (row + 0.5)) / 24}
                  y2={top + (textHeight * (row + 0.5)) / 24}
                  stroke="#a5adba"
                  strokeWidth=".07"
                />
              ))}
            </svg>
          </div>
        </div>
        <div className="office-page-settings-scope">
          {select(interfaceCopy('应用于'), scope, ['整篇文档', '插入点之后'], setScope)}
        </div>
        {!session && (
          <StatusNotice as="p" tone="info" className="office-page-settings-notice">
            {interfaceCopy('仅预览设置，暂不应用到文档')}
          </StatusNotice>
        )}
      </div>
    </Modal>
  );
}
