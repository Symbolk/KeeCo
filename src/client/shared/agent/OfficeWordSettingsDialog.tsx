import { useId, useState, type ReactNode } from 'react';
import { Palette } from 'lucide-react';
import { Button, Checkbox, InputNumber, Modal, Segmented, Select } from '@keeco/components/basic';
import { ColorInput } from '@keeco/components/basic/SpecialFields';
import type { DocxBlock } from '../api/office';
import { OFFICE_THEME_EA_FONTS, OFFICE_THEME_LATIN_FONTS } from './OfficeStylePickers';
import './OfficeWordSettingsDialog.css';

type Format = NonNullable<DocxBlock['format']>;
export type WordSettingsKind = 'font' | 'paragraph';
const previewNotice = '仅预览设置，暂不应用到文档';

/** Frontend settings drafts only. No session or write callback crosses this boundary. */
export function OfficeWordSettingsDialog({
  kind,
  format,
  onClose
}: {
  kind: WordSettingsKind;
  format: Format;
  onClose: () => void;
}) {
  const id = useId();
  const [tab, setTab] = useState('0');
  const [draft, setDraft] = useState<Record<string, string | number | boolean>>({
    fontEa: format.fontEa || '默认字体',
    fontLatin: format.fontLatin || '(使用中文字体)',
    shape: format.bold ? (format.italic ? '加粗 倾斜' : '加粗') : format.italic ? '倾斜' : '常规',
    size: format.fontSizePt || 10.5,
    color: format.textColor || '#000000',
    underline: format.underline ? '单下划线' : '(无)',
    underlineColor: '#000000',
    strike: Boolean(format.strike),
    superscript: format.verticalAlign === 'superscript',
    subscript: format.verticalAlign === 'subscript',
    scale: 100,
    spacing: '标准',
    spacingValue: 0,
    fontGrid: true,
    align: { left: '左对齐', center: '居中', right: '右对齐', justify: '两端对齐' }[
      format.align || 'left'
    ],
    outline: '正文文本',
    special: format.firstLineChars ? '首行缩进' : '(无)',
    specialValue: format.firstLineChars || 0,
    before: format.spaceBeforePt || 0,
    after: format.spaceAfterPt || 0,
    beforeUnit: '磅',
    afterUnit: '磅',
    line: '多倍行距',
    lineValue: (format.lineSpacingPercent || 100) / 100,
    paragraphGrid: true,
    chineseBreak: true,
    autoLatin: true,
    autoNumber: true,
    textAlign: '自动'
  });
  const change = (key: string, value: string | number | boolean) =>
    setDraft((previous) => ({ ...previous, [key]: value }));
  const choice = (key: string, label: string, values: string[], fallback = values[0]!) => (
    <label className="office-word-settings-field">
      <span>{label}</span>
      <Select
        size="small"
        aria-label={label}
        value={String(draft[key] ?? fallback)}
        options={[...new Set([String(draft[key] ?? fallback), ...values])].map((value) => ({
          value,
          label: value
        }))}
        onChange={(value) => change(key, value)}
      />
    </label>
  );
  const number = (key: string, label: string, unit?: string, disabled = false) => (
    <label className="office-word-settings-field">
      <span>{label}</span>
      <span className="office-word-settings-number">
        <InputNumber
          size="small"
          aria-label={label}
          value={Number(draft[key] ?? 0)}
          disabled={disabled}
          onChange={(value) => {
            if (value !== null) change(key, value);
          }}
        />
        {unit ? <span>{unit}</span> : null}
      </span>
    </label>
  );
  const measure = (key: string, label: string, units: string[], disabled = false) => (
    <div className="office-word-settings-measure">
      {number(key, label, undefined, disabled)}
      <Select
        size="small"
        aria-label={`${label}单位`}
        disabled={disabled}
        value={String(draft[`${key}Unit`] ?? units[0])}
        options={units.map((value) => ({ value, label: value }))}
        onChange={(value) => change(`${key}Unit`, value)}
      />
    </div>
  );
  const check = (key: string, label: string, exclusive?: string) => (
    <Checkbox
      checked={Boolean(draft[key])}
      onChange={(event) =>
        setDraft((previous) => ({
          ...previous,
          [key]: event.target.checked,
          ...(event.target.checked && exclusive ? { [exclusive]: false } : {})
        }))
      }
    >
      {label}
    </Checkbox>
  );
  const group = (label: string, children: ReactNode, className = '') => (
    <fieldset className={`office-word-settings-group ${className}`}>
      <legend>{label}</legend>
      {children}
    </fieldset>
  );
  const font = kind === 'font';
  const tabs = font ? ['字体', '高级'] : ['缩进和间距', '换行和分页', '中文版式'];
  return (
    <Modal
      open
      title={font ? '字体' : '段落'}
      overlaySize={font ? 'compact' : 'standard'}
      centered
      onCancel={onClose}
      destroyOnHidden
      footer={
        <div className="office-word-settings-footer">
          {!font ? (
            <Button type="text" disabled title="制表位暂未接入">
              制表位
            </Button>
          ) : null}
          <span className="office-word-settings-footer-spacer" />
          <Button type="text" onClick={onClose}>
            取消
          </Button>
          <Button type="text" disabled title={previewNotice}>
            确定
          </Button>
        </div>
      }
    >
      <div className={`office-word-settings ${font ? 'office-word-settings-font' : ''}`}>
        <div className="office-word-settings-tabs">
          <Segmented
            size="small"
            aria-label={font ? '字体设置分类' : '段落设置分类'}
            value={tab}
            options={tabs.map((label, index) => ({ label, value: String(index) }))}
            onChange={setTab}
          />
        </div>
        <div className="office-word-settings-content" role="region" aria-label={tabs[Number(tab)]}>
          {font && tab === '0' ? (
            <>
              <div className="office-word-settings-grid">
                {choice('fontEa', '中文字体', ['默认字体', ...OFFICE_THEME_EA_FONTS])}
                {choice('shape', '字形', ['常规', '倾斜', '加粗', '加粗 倾斜'])}
                {choice('fontLatin', '西文字体', ['(使用中文字体)', ...OFFICE_THEME_LATIN_FONTS])}
                <label className="office-word-settings-field">
                  <span>字号</span>
                  <Select
                    size="small"
                    aria-label="字号"
                    value={Number(draft.size)}
                    options={[
                      ...(![
                        42, 36, 26, 24, 22, 18, 16, 15, 14, 12, 10.5, 9, 7.5, 6.5, 5.5
                      ].includes(Number(draft.size))
                        ? [{ value: Number(draft.size), label: `${draft.size} 磅` }]
                        : []),
                      ...(
                        [
                          ['初号', 42],
                          ['小初', 36],
                          ['一号', 26],
                          ['小一', 24],
                          ['二号', 22],
                          ['小二', 18],
                          ['三号', 16],
                          ['小三', 15],
                          ['四号', 14],
                          ['小四', 12],
                          ['五号', 10.5],
                          ['小五', 9],
                          ['六号', 7.5],
                          ['小六', 6.5],
                          ['七号', 5.5]
                        ] as const
                      ).map(([label, value]) => ({ label, value }))
                    ]}
                    onChange={(value) => change('size', value)}
                  />
                </label>
              </div>
              {group(
                '颜色和下划线',
                <div className="office-word-settings-grid">
                  <div className="office-word-settings-field">
                    <span>字体颜色</span>
                    <ColorInput
                      aria-label="字体颜色预览"
                      value={String(draft.color)}
                      onChange={(value) => change('color', value)}
                    >
                      <span className="office-word-settings-color">
                        <span
                          className="office-word-settings-color-swatch"
                          style={{ background: String(draft.color) }}
                        />
                        <Palette size={14} aria-hidden />
                      </span>
                    </ColorInput>
                  </div>
                  <span />
                  {choice('underline', '下划线', [
                    '(无)',
                    '单下划线',
                    '双下划线',
                    '粗下划线',
                    '点状下划线',
                    '虚线下划线',
                    '点划线下划线',
                    '双点划线下划线',
                    '波浪下划线'
                  ])}
                  <div className="office-word-settings-field">
                    <span>下划线颜色</span>
                    <ColorInput
                      aria-label="下划线颜色预览"
                      disabled={draft.underline === '(无)'}
                      value={String(draft.underlineColor)}
                      onChange={(value) => change('underlineColor', value)}
                    />
                  </div>
                </div>
              )}
              {group(
                '效果',
                <div className="office-word-settings-effects">
                  {check('strike', '删除线', 'doubleStrike')}
                  {check('doubleStrike', '双删除线', 'strike')}
                  {check('uppercase', '全部大写字母', 'smallCaps')}
                  {check('smallCaps', '小型大写字母', 'uppercase')}
                  {check('superscript', '上标', 'subscript')}
                  {check('subscript', '下标', 'superscript')}
                </div>
              )}
            </>
          ) : null}
          {font && tab === '1'
            ? group(
                '字体间距',
                <>
                  <div className="office-word-settings-grid">
                    {number('scale', '缩放', '%')}
                    <span />
                    {choice('spacing', '间距', ['标准', '加宽', '紧缩'])}
                    {measure('spacingValue', '值', ['磅'], draft.spacing === '标准')}
                  </div>
                  {check('fontGrid', '定义文档网格时对齐网格')}
                </>
              )
            : null}
          {!font && tab === '0' ? (
            <>
              {group(
                '常规',
                <div className="office-word-settings-grid">
                  {choice('align', '对齐方式', [
                    '左对齐',
                    '居中',
                    '右对齐',
                    '两端对齐',
                    '分散对齐'
                  ])}
                  {choice('outline', '大纲级别', [
                    '正文文本',
                    ...Array.from({ length: 9 }, (_, index) => `${index + 1}级`)
                  ])}
                </div>
              )}
              {group(
                '缩进',
                <div className="office-word-settings-grid">
                  {measure('left', '左侧', ['字符', '厘米', '磅'])}
                  {measure('right', '右侧', ['字符', '厘米', '磅'])}
                  {choice('special', '特殊格式', ['(无)', '首行缩进', '悬挂缩进'])}
                  {measure(
                    'specialValue',
                    '磅值',
                    ['字符', '厘米', '磅'],
                    draft.special === '(无)'
                  )}
                </div>
              )}
              {group(
                '间距',
                <>
                  <div className="office-word-settings-grid">
                    {measure('before', '段前', ['行', '磅'])}
                    {measure('after', '段后', ['行', '磅'])}
                    {choice('line', '行距', [
                      '单倍行距',
                      '1.5 倍行距',
                      '2 倍行距',
                      '最小值',
                      '固定值',
                      '多倍行距'
                    ])}
                    {number(
                      'lineValue',
                      '设置值',
                      draft.line === '多倍行距' ? '倍' : '磅',
                      !['最小值', '固定值', '多倍行距'].includes(String(draft.line))
                    )}
                  </div>
                  <div className="office-word-settings-checks">
                    {check('noStyleSpace', '不要在相同样式的段落间增加间距')}
                    {check('paragraphGrid', '在定义文档网格时对齐网格')}
                  </div>
                </>
              )}
            </>
          ) : null}
          {!font && tab === '1'
            ? group(
                '分页',
                <div className="office-word-settings-checks">
                  {check('widow', '孤行控制')}
                  {check('keepNext', '与下段同页')}
                  {check('keepLines', '段中不分页')}
                  {check('pageBefore', '段前分页')}
                </div>
              )
            : null}
          {!font && tab === '2' ? (
            <>
              {group(
                '换行',
                <div className="office-word-settings-checks">
                  {check('chineseBreak', '按中文习惯控制首尾字符')}
                  {check('wordBreak', '允许西文在单词中间换行')}
                </div>
              )}
              {group(
                '字符间距',
                <div className="office-word-settings-checks">
                  {check('autoLatin', '自动调整中文与西文的间距')}
                  {check('autoNumber', '自动调整中文与数字的间距')}
                </div>
              )}
              <div className="office-word-settings-grid">
                {choice('textAlign', '文本对齐方式', ['顶端', '居中', '基线', '底部', '自动'])}
                <Button type="text" disabled title="中文版式选项暂未接入">
                  选项
                </Button>
              </div>
            </>
          ) : null}
        </div>
        {group(
          '预览',
          <div className="office-word-settings-preview" aria-label="设置示例预览">
            {font ? (
              <span
                style={{
                  color: String(draft.color),
                  fontSize: `${Math.min(48, Math.max(6, Number(draft.size)))}pt`,
                  fontFamily: draft.fontEa === '默认字体' ? undefined : String(draft.fontEa),
                  fontWeight: String(draft.shape).includes('加粗') ? 700 : 400,
                  fontStyle: String(draft.shape).includes('倾斜') ? 'italic' : 'normal',
                  textDecorationLine:
                    [
                      draft.underline !== '(无)' && 'underline',
                      (draft.strike || draft.doubleStrike) && 'line-through'
                    ]
                      .filter(Boolean)
                      .join(' ') || 'none',
                  textDecorationColor: String(draft.underlineColor),
                  textDecorationStyle:
                    draft.underline === '波浪下划线'
                      ? 'wavy'
                      : draft.underline === '双下划线' || draft.doubleStrike
                        ? 'double'
                        : 'solid',
                  textTransform: draft.uppercase ? 'uppercase' : undefined,
                  fontVariant: draft.smallCaps ? 'small-caps' : undefined,
                  letterSpacing:
                    draft.spacing === '标准'
                      ? undefined
                      : `${Number(draft.spacingValue) * (draft.spacing === '紧缩' ? -1 : 1)}pt`,
                  transform: `scaleX(${Math.min(300, Math.max(10, Number(draft.scale))) / 100})`,
                  verticalAlign: draft.superscript ? 'super' : draft.subscript ? 'sub' : undefined
                }}
              >
                中文 Aa
              </span>
            ) : (
              <div
                className="office-word-settings-paragraph-preview"
                style={{
                  textAlign:
                    draft.align === '居中'
                      ? 'center'
                      : draft.align === '右对齐'
                        ? 'right'
                        : draft.align === '两端对齐'
                          ? 'justify'
                          : 'left'
                }}
              >
                <p>前一段落前一段落前一段落前一段落前一段落</p>
                <p>示例文本示例文本示例文本示例文本示例文本示例文本</p>
                <p>下一段落下一段落下一段落下一段落下一段落</p>
              </div>
            )}
          </div>
        )}
        <p id={`${id}-notice`} className="office-word-settings-notice">
          {previewNotice}
        </p>
      </div>
    </Modal>
  );
}
