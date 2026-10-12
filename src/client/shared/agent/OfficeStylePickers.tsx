import { UnifiedSearchInput } from '@keeco/components/basic/UnifiedSearchInput';
import { Select as AntSelect, Popover } from '@keeco/components/basic';
import { Check, Pipette } from 'lucide-react';
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import type { OfficeCommand, OfficeThemeInfo } from '../api/office';

export const OFFICE_THEME_EA_FONTS = ['微软雅黑', '宋体', '黑体', '楷体', '仿宋', '思源黑体'];
export const OFFICE_THEME_LATIN_FONTS = [
  'Arial',
  'Calibri',
  'Segoe UI',
  'Times New Roman',
  'Georgia',
  'Verdana'
];

/** Deck-wide visual standards: distinct title/body fonts, semantic brand
 * colors and the master background. This deliberately does not present itself
 * as a full template or layout replacement. */
export function OfficeThemeAuthoring({
  theme,
  masterBackground,
  previewIdentity,
  sourceSvg,
  disabled,
  onPreview,
  onPreflight,
  onApply,
  children
}: {
  theme: OfficeThemeInfo;
  masterBackground?: string;
  previewIdentity: string;
  sourceSvg?: string;
  disabled?: boolean;
  onPreview: (commands: OfficeCommand[]) => Promise<string>;
  onPreflight: (commands: OfficeCommand[]) => Promise<OfficeThemePreflight>;
  onApply: (commands: OfficeCommand[]) => Promise<boolean> | undefined;
  children: ReactNode;
}) {
  const [fonts, setFonts] = useState<Record<string, string>>({});
  const [colors, setColors] = useState<Record<string, string>>({});
  const [background, setBackground] = useState<string>();
  const [candidateSvg, setCandidateSvg] = useState('');
  const [preflight, setPreflight] = useState<OfficeThemePreflight>();
  const [previewedIdentity, setPreviewedIdentity] = useState('');
  const [previewedCommands, setPreviewedCommands] = useState('');
  const [loading, setLoading] = useState(false);
  const [applying, setApplying] = useState(false);
  const [error, setError] = useState('');
  const requestId = useRef(0);
  const clearPreview = () => {
    requestId.current += 1;
    setCandidateSvg('');
    setPreflight(undefined);
    setPreviewedIdentity('');
    setPreviewedCommands('');
    setLoading(false);
    setError('');
  };
  useEffect(() => {
    requestId.current += 1;
    setFonts({});
    setColors({});
    setBackground(undefined);
    setCandidateSvg('');
    setPreflight(undefined);
    setPreviewedIdentity('');
    setPreviewedCommands('');
    setLoading(false);
    setError('');
  }, [previewIdentity]);
  const changeFont = (role: string, value: string) => {
    clearPreview();
    setFonts((previous) => {
      const next = { ...previous };
      if (value === theme.fonts?.[role as keyof NonNullable<OfficeThemeInfo['fonts']>])
        delete next[role];
      else next[role] = value;
      return next;
    });
  };
  const changeColor = (slot: string, value: string) => {
    clearPreview();
    setColors((previous) => {
      const next = { ...previous };
      if (value.slice(1).toUpperCase() === theme[slot as keyof OfficeThemeInfo]) delete next[slot];
      else next[slot] = value;
      return next;
    });
  };
  const changeBackground = (value: string) => {
    clearPreview();
    setBackground(value);
  };
  const commands: OfficeCommand[] = [
    ...(Object.keys(fonts).length ? [{ type: 'setThemeFonts', ...fonts }] : []),
    ...(Object.keys(colors).length ? [{ type: 'setThemeColors', colors }] : []),
    ...(background ? [{ type: 'setMasterBackground', color: background }] : [])
  ];
  const serializedCommands = JSON.stringify(commands);
  const preview = () => {
    if (commands.length === 0 || loading || applying || disabled) return;
    const nextRequest = ++requestId.current;
    const candidate = [...commands];
    setCandidateSvg('');
    setPreflight(undefined);
    setError('');
    setLoading(true);
    void Promise.all([onPreview(candidate), onPreflight(candidate)])
      .then(([svg, checked]) => {
        if (requestId.current !== nextRequest) return;
        if (
          !svg ||
          !Number.isSafeInteger(checked.totalSlides) ||
          checked.totalSlides < 1 ||
          checked.checkedSlides !== checked.totalSlides ||
          !Array.isArray(checked.issues)
        ) {
          setError('候选预览或全篇预检不完整，请重试');
          return;
        }
        setCandidateSvg(svg);
        setPreflight(checked);
        setPreviewedIdentity(previewIdentity);
        setPreviewedCommands(JSON.stringify(candidate));
      })
      .catch((reason: unknown) => {
        if (requestId.current === nextRequest)
          setError(reason instanceof Error ? reason.message : '预览失败，请重试');
      })
      .finally(() => {
        if (requestId.current === nextRequest) setLoading(false);
      });
  };
  const applyCandidate = async () => {
    if (!candidateSvg || !preflight?.safeToApply || loading || applying || disabled) return;
    if (previewedIdentity !== previewIdentity || previewedCommands !== serializedCommands) {
      setError('文稿或调整项已变化，请重新预览');
      return;
    }
    setApplying(true);
    setError('');
    try {
      const saved = await onApply(commands);
      if (saved) {
        setFonts({});
        setColors({});
        setBackground(undefined);
        clearPreview();
      } else setError('尚未保存品牌规范，请检查文稿状态后重试');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '应用失败，请重试');
    } finally {
      setApplying(false);
    }
  };
  const blockingIssues =
    preflight?.issues.filter(
      (issue) =>
        issue.introducedMissingCount > 0 ||
        issue.introducedOverflowCount > 0 ||
        issue.worsenedOverflowCount > 0
    ) ?? [];
  const existingIssues =
    preflight?.issues.filter(
      (issue) => issue.baselineMissingCount > 0 || issue.baselineOverflowCount > 0
    ) ?? [];
  return (
    <Popover
      trigger="click"
      placement="bottomLeft"
      disabled={disabled}
      classNames={{ root: 'office-float-overlay office-theme-authoring-overlay' }}
      content={
        <div className="office-theme-authoring">
          <header>
            <strong>自定义品牌规范</strong>
            <small>组合字体、配色与母版背景，先核对真实文稿，再应用到整份演示。</small>
          </header>
          <div className="office-theme-authoring-controls">
            <div className="office-authoring-row">
              <label>中文标题字体</label>
              <AntSelect
                aria-label="中文标题字体"
                value={String(fonts.majorEa ?? theme.fonts?.majorEa ?? '')}
                disabled={disabled}
                onChange={(selectedValue) => changeFont('majorEa', selectedValue)}
                options={[
                  { value: '', disabled: true, label: <>跟随当前主题</> },
                  ...OFFICE_THEME_EA_FONTS.map((font) => ({
                    value: String(font),
                    label: <>{font}</>
                  }))
                ]}
              />
            </div>
            <div className="office-authoring-row">
              <label>中文正文字体</label>
              <AntSelect
                aria-label="中文正文字体"
                value={String(fonts.minorEa ?? theme.fonts?.minorEa ?? '')}
                disabled={disabled}
                onChange={(selectedValue) => changeFont('minorEa', selectedValue)}
                options={[
                  { value: '', disabled: true, label: <>跟随当前主题</> },
                  ...OFFICE_THEME_EA_FONTS.map((font) => ({
                    value: String(font),
                    label: <>{font}</>
                  }))
                ]}
              />
            </div>
            <div className="office-authoring-row">
              <label>西文标题字体</label>
              <AntSelect
                aria-label="西文标题字体"
                value={String(fonts.majorLatin ?? theme.fonts?.majorLatin ?? '')}
                disabled={disabled}
                onChange={(selectedValue) => changeFont('majorLatin', selectedValue)}
                options={[
                  { value: '', disabled: true, label: <>跟随当前主题</> },
                  ...OFFICE_THEME_LATIN_FONTS.map((font) => ({
                    value: String(font),
                    label: <>{font}</>
                  }))
                ]}
              />
            </div>
            <div className="office-authoring-row">
              <label>西文正文字体</label>
              <AntSelect
                aria-label="西文正文字体"
                value={String(fonts.minorLatin ?? theme.fonts?.minorLatin ?? '')}
                disabled={disabled}
                onChange={(selectedValue) => changeFont('minorLatin', selectedValue)}
                options={[
                  { value: '', disabled: true, label: <>跟随当前主题</> },
                  ...OFFICE_THEME_LATIN_FONTS.map((font) => ({
                    value: String(font),
                    label: <>{font}</>
                  }))
                ]}
              />
            </div>
            <div className="office-authoring-row">
              <label>品牌色</label>
              <span className="office-authoring-colors">
                {(
                  [
                    ['ink', '主文字'],
                    ['accent', '强调色'],
                    ['paper', '背景'],
                    ['soft', '浅色背景'],
                    ['muted', '次要文字']
                  ] as const
                ).map(([slot, name]) => (
                  <input
                    key={slot}
                    type="color"
                    aria-label={`品牌色 ${name}`}
                    title={name}
                    disabled={disabled}
                    value={colors[slot] ?? `#${theme[slot]}`}
                    onChange={(event) => changeColor(slot, event.target.value)}
                  />
                ))}
              </span>
            </div>
            <div className="office-authoring-row">
              <label>母版背景</label>
              <input
                type="color"
                aria-label="母版背景"
                disabled={disabled}
                value={
                  background?.startsWith('#')
                    ? background
                    : masterBackground?.startsWith('#')
                      ? masterBackground
                      : `#${theme.paper}`
                }
                onChange={(event) => changeBackground(event.target.value)}
              />
              <button type="button" disabled={disabled} onClick={() => changeBackground('inherit')}>
                还原
              </button>
              <button
                type="button"
                disabled={disabled}
                onClick={() => changeBackground('transparent')}
              >
                透明
              </button>
            </div>
          </div>
          <div className="office-theme-authoring-actions">
            <span>
              {commands.length ? `已调整 ${commands.length} 组规范` : '调整后可预览真实页面'}
            </span>
            <button
              type="button"
              disabled={!commands.length || loading || applying || disabled}
              onClick={preview}
            >
              {loading ? '检查中…' : '预览并检查全篇'}
            </button>
          </div>
          {error ? (
            <p className="office-theme-authoring-error" role="alert">
              {error}
            </p>
          ) : null}
          {candidateSvg ? (
            <div className={`office-theme-preview-stage${sourceSvg ? ' is-comparing' : ''}`}>
              {sourceSvg ? (
                <figure>
                  <figcaption>当前页</figcaption>
                  <img
                    src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(sourceSvg)}`}
                    alt="当前页面视觉效果"
                  />
                </figure>
              ) : null}
              <figure>
                <figcaption>候选</figcaption>
                <img
                  src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(candidateSvg)}`}
                  alt="自定义品牌规范候选预览"
                />
              </figure>
            </div>
          ) : null}
          {preflight ? (
            <div className="office-theme-preflight" role="status">
              <strong>
                已检查全篇 {preflight.checkedSlides}/{preflight.totalSlides} 页
              </strong>
              <span>
                {blockingIssues.length
                  ? `${blockingIssues.length} 页出现新增或加重的文字溢出、渲染缺失，暂不能应用。`
                  : preflight.safeToApply
                    ? '本次调整未新增文字溢出或渲染缺失。'
                    : '预检未通过，暂不能应用。'}
              </span>
              {existingIssues.length ? (
                <span>原稿已有 {existingIssues.length} 页问题，应用后仍需核对。</span>
              ) : null}
              {blockingIssues.length ? (
                <ul>
                  {blockingIssues.slice(0, 8).map((issue) => (
                    <li key={issue.slideId}>
                      {issue.label ?? issue.slideId}：新增 {issue.introducedOverflowCount}{' '}
                      处溢出、加重 {issue.worsenedOverflowCount} 处，新增{' '}
                      {issue.introducedMissingCount} 处渲染缺失
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
          ) : null}
          <button
            type="button"
            className="office-theme-authoring-apply"
            disabled={!candidateSvg || !preflight?.safeToApply || loading || applying || disabled}
            onClick={() => void applyCandidate()}
          >
            {applying ? '应用中…' : '应用到整份文稿'}
          </button>
        </div>
      }
    >
      {children}
    </Popover>
  );
}

export interface OfficeThemePagePreview {
  slideId: string;
  label: string;
  svg: string;
}

export interface OfficeThemePreflight {
  totalSlides: number;
  checkedSlides: number;
  safeToApply: boolean;
  issues: {
    slideId: string;
    label?: string;
    missingCount: number;
    overflowCount: number;
    baselineMissingCount: number;
    baselineOverflowCount: number;
    introducedMissingCount: number;
    introducedOverflowCount: number;
    worsenedOverflowCount: number;
    unsupportedVisualCount: number;
  }[];
}

export function OfficeThemeGallery({
  themes,
  selected,
  previewIdentity,
  sourceSlideId,
  sourceSvg,
  disabled,
  onPreview,
  onPreflight,
  onPick,
  children
}: {
  themes: Record<string, OfficeThemeInfo>;
  selected: string;
  previewIdentity: string;
  sourceSlideId?: string;
  sourceSvg?: string;
  disabled?: boolean;
  onPreview: (key: string) => Promise<OfficeThemePagePreview[]>;
  onPreflight: (key: string) => Promise<OfficeThemePreflight>;
  onPick: (key: string) => Promise<boolean> | undefined;
  children: ReactNode;
}) {
  const [candidate, setCandidate] = useState('');
  const [query, setQuery] = useState('');
  const [previews, setPreviews] = useState<OfficeThemePagePreview[]>([]);
  const [preflight, setPreflight] = useState<OfficeThemePreflight>();
  const [activePage, setActivePage] = useState('');
  const [previewedIdentity, setPreviewedIdentity] = useState('');
  const [loading, setLoading] = useState(false);
  const [applying, setApplying] = useState(false);
  const [error, setError] = useState('');
  const requestId = useRef(0);
  useEffect(() => {
    requestId.current += 1;
    setCandidate('');
    setPreviews([]);
    setPreflight(undefined);
    setActivePage('');
    setPreviewedIdentity('');
    setLoading(false);
    setError('');
  }, [previewIdentity]);

  const choose = (key: string) => {
    const nextRequest = ++requestId.current;
    setCandidate(key);
    setPreviews([]);
    setPreflight(undefined);
    setActivePage('');
    setPreviewedIdentity('');
    setError('');
    setLoading(true);
    void Promise.all([onPreview(key), onPreflight(key)])
      .then(([pages, checked]) => {
        if (requestId.current === nextRequest) {
          if (pages.length === 0 || pages.some((page) => !page.slideId || !page.svg)) {
            setError('未能生成可核对的页面预览');
            return;
          }
          if (
            !Number.isSafeInteger(checked.totalSlides) ||
            checked.totalSlides < 1 ||
            checked.checkedSlides !== checked.totalSlides ||
            !Array.isArray(checked.issues)
          ) {
            setError('全篇适配预检不完整，请重试');
            return;
          }
          setPreviews(pages);
          setPreflight(checked);
          setActivePage(pages[0].slideId);
          setPreviewedIdentity(previewIdentity);
        }
      })
      .catch((reason: unknown) => {
        if (requestId.current === nextRequest)
          setError(reason instanceof Error ? reason.message : '预览失败，请重试');
      })
      .finally(() => {
        if (requestId.current === nextRequest) setLoading(false);
      });
  };

  const applyCandidate = async () => {
    if (
      !candidate ||
      previews.length === 0 ||
      !preflight?.safeToApply ||
      loading ||
      applying ||
      disabled
    )
      return;
    if (previewedIdentity !== previewIdentity) {
      setError('文档已变化，请重新预览后应用');
      return;
    }
    setApplying(true);
    setError('');
    try {
      const saved = await onPick(candidate);
      if (!saved) setError('尚未保存视觉规范，请检查文档状态后重试');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '应用失败，请重试');
    } finally {
      setApplying(false);
    }
  };

  const activePreview = previews.find((page) => page.slideId === activePage) ?? previews[0];
  const visibleThemes = Object.entries(themes).filter(([key, value]) =>
    `${key} ${value.label}`.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())
  );
  const sourceComparison = Boolean(
    activePreview && sourceSvg && sourceSlideId === activePreview.slideId
  );
  const blockingIssues =
    preflight?.issues.filter(
      (issue) =>
        issue.introducedMissingCount > 0 ||
        issue.introducedOverflowCount > 0 ||
        issue.worsenedOverflowCount > 0
    ) ?? [];
  const existingIssues =
    preflight?.issues.filter(
      (issue) => issue.baselineMissingCount > 0 || issue.baselineOverflowCount > 0
    ) ?? [];
  const visualWarnings =
    preflight?.issues.filter((issue) => issue.unsupportedVisualCount > 0) ?? [];

  return (
    <Popover
      trigger="click"
      placement="bottomLeft"
      arrow={false}
      disabled={disabled}
      classNames={{ root: 'office-float-overlay office-theme-gallery-overlay' }}
      content={
        <div className="office-visual-standards-picker">
          <header>
            <span className="office-theme-eyebrow">KEECO · DESIGN STUDIO</span>
            <div className="office-theme-heading">
              <strong>视觉规范</strong>
              <span>演示文稿</span>
            </div>
            <small>统一配色、标题/正文字体与效果；保留当前模板、版式和形状。</small>
          </header>
          <div className="office-theme-gallery-layout">
            <div className="office-theme-discovery">
              <div className="office-theme-discovery-heading">
                <strong>方案库</strong>
                <span>{visibleThemes.length} 组</span>
              </div>
              <UnifiedSearchInput
                type="search"
                aria-label="搜索视觉规范"
                placeholder="搜索名称或风格"
                value={query}
                onChange={(value) => setQuery(value)}
              />
              <small>卡片为风格示意；右侧展示文稿真实页面。</small>
              <div className="office-theme-gallery" role="listbox" aria-label="视觉规范画廊">
                {visibleThemes.map(([key, value]) => (
                  <button
                    key={key}
                    type="button"
                    role="option"
                    aria-selected={candidate === key}
                    className={`office-theme-card${candidate === key ? ' is-active' : ''}`}
                    onClick={() => choose(key)}
                    style={
                      {
                        '--theme-ink': `#${value.ink}`,
                        '--theme-accent': `#${value.accent}`,
                        '--theme-paper': `#${value.paper}`,
                        '--theme-soft': `#${value.soft}`
                      } as CSSProperties
                    }
                  >
                    <span className="office-theme-card-specimen" aria-hidden>
                      <span className="office-theme-specimen-cover">
                        <i />
                        <b />
                        <em />
                      </span>
                      <span className="office-theme-specimen-content">
                        <i />
                        <b />
                        <em />
                      </span>
                      <span className="office-theme-specimen-data">
                        <i />
                        <b />
                        <em />
                      </span>
                    </span>
                    <span className="office-theme-card-name">
                      <span>{value.label}</span>
                      {selected === key ? (
                        <span className="office-theme-card-check" aria-label="已应用">
                          <Check size={12} aria-hidden />
                        </span>
                      ) : null}
                    </span>
                    <span className="office-theme-card-colors" aria-hidden>
                      {[value.ink, value.accent, value.muted, value.soft, value.paper].map(
                        (color, index) => (
                          <i key={`${color}:${index}`} style={{ background: `#${color}` }} />
                        )
                      )}
                    </span>
                    <small className="office-theme-card-detail">
                      {value.fonts?.majorEa && value.fonts?.minorEa
                        ? `${value.fonts.majorEa} / ${value.fonts.minorEa}`
                        : '沿用主题字体'}
                      {value.effects?.coverGradient ? ' · 渐变' : ''}
                      {value.effects?.shadow ? ' · 阴影' : ''}
                    </small>
                  </button>
                ))}
                {visibleThemes.length === 0 ? (
                  <p className="office-theme-empty">没有匹配的视觉规范，请尝试其他名称。</p>
                ) : null}
              </div>
            </div>
            <section className="office-theme-preview" aria-label="视觉规范页面预览">
              <div className="office-theme-preview-heading">
                <span>真实文稿预览</span>
                <strong>
                  {candidate
                    ? `${themes[candidate]?.label ?? candidate} · 页面样本`
                    : '选择视觉规范'}
                </strong>
                {previews.length > 0 ? <small>已生成 {previews.length} 个页面样本</small> : null}
              </div>
              {loading ? <p role="status">正在生成页面样本并检查全篇…</p> : null}
              {activePreview ? (
                <>
                  <div
                    className={`office-theme-preview-stage${sourceComparison ? ' is-comparing' : ''}`}
                  >
                    {sourceComparison ? (
                      <figure>
                        <figcaption>当前</figcaption>
                        <img
                          src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(sourceSvg ?? '')}`}
                          alt={`${activePreview.label}当前视觉效果`}
                        />
                      </figure>
                    ) : null}
                    <figure>
                      <figcaption>候选</figcaption>
                      <img
                        src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(activePreview.svg)}`}
                        alt={`${activePreview.label}应用候选视觉规范后的预览`}
                      />
                    </figure>
                  </div>
                  <div className="office-theme-preview-pages" role="group" aria-label="预览页面">
                    {previews.map((page) => (
                      <button
                        key={page.slideId}
                        type="button"
                        aria-pressed={page.slideId === activePreview.slideId}
                        aria-label={page.label}
                        onClick={() => setActivePage(page.slideId)}
                      >
                        <img
                          src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(page.svg)}`}
                          alt=""
                        />
                        <span>{page.label}</span>
                      </button>
                    ))}
                  </div>
                </>
              ) : !loading ? (
                <p>点击左侧方案，使用文稿中的真实页面预览。</p>
              ) : null}
              {error ? <p role="alert">{error}</p> : null}
              {preflight ? (
                <div className="office-theme-preflight" role="status">
                  <strong>
                    已检查全篇 {preflight.checkedSlides}/{preflight.totalSlides} 页
                  </strong>
                  {blockingIssues.length > 0 ? (
                    <span>
                      有 {blockingIssues.length}{' '}
                      页出现新增或加重的文字溢出、渲染缺失，暂不能整篇应用。
                    </span>
                  ) : !preflight.safeToApply ? (
                    <span>预检未通过，暂不能整篇应用；请重试或检查文稿状态。</span>
                  ) : (
                    <span>本次主题切换未新增文字溢出或渲染缺失。</span>
                  )}
                  {existingIssues.length > 0 ? (
                    <span>
                      原稿已有 {existingIssues.length} 页存在溢出或渲染缺失，应用后仍需核对。
                    </span>
                  ) : null}
                  {visualWarnings.length > 0 ? (
                    <span>
                      另有 {visualWarnings.length}{' '}
                      页包含当前预览未完整支持的视觉效果，请在原文件中核对。
                    </span>
                  ) : null}
                  {blockingIssues.length > 0 ? (
                    <ul>
                      {blockingIssues.slice(0, 8).map((issue) => (
                        <li key={issue.slideId}>
                          {issue.label ?? issue.slideId}：新增 {issue.introducedOverflowCount}{' '}
                          处文字溢出、加重 {issue.worsenedOverflowCount} 处，新增{' '}
                          {issue.introducedMissingCount} 处渲染缺失
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </div>
              ) : null}
              <small>
                样本预览和全篇预检都不会修改文档；通过后应用将更新整份演示文稿的共享视觉规范。
              </small>
              <button
                type="button"
                disabled={
                  previews.length === 0 ||
                  !preflight?.safeToApply ||
                  loading ||
                  applying ||
                  disabled
                }
                onClick={() => void applyCandidate()}
              >
                {applying ? '应用中…' : '应用到整份文稿'}
              </button>
            </section>
          </div>
          <p>模板、版式、图形与页面结构的组合属于整套设计方案，可在对话中要求重新设计。</p>
        </div>
      }
    >
      {children}
    </Popover>
  );
}

const STANDARD_COLORS = [
  '#000000',
  '#404040',
  '#808080',
  '#BFBFBF',
  '#FFFFFF',
  '#7A1F1F',
  '#FF4D4F',
  '#FA8C16',
  '#FADB14',
  '#52C41A',
  '#13C2C2',
  '#1677FF',
  '#7C3AED',
  '#EB2F96',
  '#8B5A2B'
];

/** Palette popover for text/fill colors: theme row first, standard row next,
 * native custom picker at the bottom; WPS/Office layout. */
export function OfficeColorPicker({
  label,
  value,
  theme,
  disabled,
  allowTransparent,
  onChange,
  children
}: {
  label: string;
  value?: string;
  theme?: OfficeThemeInfo;
  disabled?: boolean;
  allowTransparent?: boolean;
  onChange: (color: string | undefined) => void;
  children: ReactNode;
}) {
  const themeColors = theme ? [`#${theme.ink}`, `#${theme.accent}`, `#${theme.muted}`] : [];
  const swatch = allowTransparent && !value ? 'transparent' : value || '#19344B';
  return (
    <Popover
      trigger="click"
      placement="bottom"
      disabled={disabled}
      classNames={{ root: 'office-float-overlay office-color-overlay' }}
      content={
        <div className="office-color-palette" role="listbox" aria-label={label}>
          {themeColors.length || allowTransparent ? (
            <>
              <div className="office-color-row-label">主题色</div>
              <div className="office-color-row">
                {themeColors.map((color) => (
                  <ColorCell
                    key={color}
                    color={color}
                    active={value?.toLowerCase() === color.toLowerCase()}
                    onPick={() => onChange(color)}
                  />
                ))}
                {allowTransparent ? (
                  <ColorCell
                    transparent
                    label="无填充"
                    active={!value}
                    onPick={() => onChange(undefined)}
                  />
                ) : null}
              </div>
            </>
          ) : null}
          <div className="office-color-row-label">标准色</div>
          <div className="office-color-row">
            {STANDARD_COLORS.map((color) => (
              <ColorCell
                key={color}
                color={color}
                active={value?.toLowerCase() === color.toLowerCase()}
                onPick={() => onChange(color)}
              />
            ))}
          </div>
          <label className="office-color-custom">
            <Pipette size={13} aria-hidden />
            自定义颜色
            <input
              type="color"
              aria-label={`自定义${label}`}
              value={swatch.startsWith('#') ? swatch : '#19344B'}
              onChange={(event) => onChange(event.target.value)}
            />
          </label>
        </div>
      }
    >
      {children}
    </Popover>
  );
}

function ColorCell({
  color,
  transparent,
  label,
  active,
  onPick
}: {
  color?: string;
  transparent?: boolean;
  label?: string;
  active?: boolean;
  onPick: () => void;
}) {
  return (
    <button
      type="button"
      role="option"
      aria-selected={Boolean(active)}
      aria-label={label ?? color}
      title={label ?? color}
      className={`office-color-cell${active ? ' is-active' : ''}`}
      style={
        transparent
          ? {
              backgroundImage:
                'linear-gradient(45deg, #d9dde3 25%, transparent 25%, transparent 75%, #d9dde3 75%), linear-gradient(45deg, #d9dde3 25%, transparent 25%, transparent 75%, #d9dde3 75%)',
              backgroundSize: '8px 8px',
              backgroundPosition: '0 0, 4px 4px'
            }
          : { background: color }
      }
      onClick={onPick}
    >
      {active ? <Check size={11} aria-hidden className="office-color-check" /> : null}
    </button>
  );
}
