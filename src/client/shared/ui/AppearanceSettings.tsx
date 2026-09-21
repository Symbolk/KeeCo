import { Slider, Switch } from 'antd';
import { Check, FileText, GripVertical, Rows3, Type } from 'lucide-react';
import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import {
  appearanceFontIds,
  appearanceFontPackages,
  type AppearanceDensity,
  type AppearanceFontId,
  type AppearanceFontSizeLevel,
  type AppearanceRadius
} from '../appearanceTypography';
import { languageOptions, type LanguageCode } from '../i18n';
import {
  adminThemePackages,
  deriveSemanticScale,
  fixedDangerBase,
  getCustomThemeHalf,
  getThemeHalf,
  listThemePackagesForMode,
  normalizeCustomThemeColor,
  themeOptions,
  type ResolvedThemeMode,
  type ThemeMode,
  type ThemePackageId,
  type ThemeSelectionId
} from '../theme';
import './AppearanceSettings.css';

const languageCards: Array<{ code: LanguageCode; glyph: string; tone: string }> = [
  { code: 'zh-CN', glyph: '文', tone: 'red' },
  { code: 'zh-TW', glyph: '繁', tone: 'violet' },
  { code: 'en-US', glyph: 'A', tone: 'blue' },
  { code: 'ja-JP', glyph: 'あ', tone: 'rose' },
  { code: 'ko-KR', glyph: '한', tone: 'cyan' }
];

export type AppearanceSettingsSection =
  | 'language'
  | 'themeMode'
  | 'themePackage'
  | 'density'
  | 'fontFamily'
  | 'fontSize'
  | 'radiusMotion';

export interface AppearanceSettingsProps {
  currentLanguage: LanguageCode;
  onLanguageChange: (language: LanguageCode) => void;
  themeMode: ThemeMode;
  resolvedThemeMode: ResolvedThemeMode;
  themePackageId: ThemeSelectionId;
  customThemeColor?: string;
  onThemeModeChange: (mode: ThemeMode) => void;
  onThemePackageChange: (id: ThemeSelectionId) => void;
  onCustomThemeColorChange?: (color: string) => void;
  fontId: AppearanceFontId;
  onFontIdChange: (id: AppearanceFontId) => void;
  fontSize: AppearanceFontSizeLevel;
  onFontSizeChange: (level: AppearanceFontSizeLevel) => void;
  density?: AppearanceDensity;
  onDensityChange?: (value: AppearanceDensity) => void;
  radius?: AppearanceRadius;
  onRadiusChange?: (value: AppearanceRadius) => void;
  motionEnabled?: boolean;
  onMotionEnabledChange?: (value: boolean) => void;
  sections?: AppearanceSettingsSection[];
  className?: string;
}

export function AppearanceSettings({
  currentLanguage,
  onLanguageChange,
  themeMode,
  resolvedThemeMode,
  themePackageId,
  customThemeColor = '#7c3aed',
  onThemeModeChange,
  onThemePackageChange,
  onCustomThemeColorChange,
  fontId,
  onFontIdChange,
  fontSize,
  onFontSizeChange,
  density: densityProp,
  onDensityChange,
  radius: radiusProp,
  onRadiusChange,
  motionEnabled: motionProp,
  onMotionEnabledChange,
  sections,
  className = ''
}: AppearanceSettingsProps) {
  function show(section: AppearanceSettingsSection) {
    return !sections || sections.includes(section);
  }
  const { t } = useTranslation();
  const [densityLocal, setDensityLocal] = useState<AppearanceDensity>('default');
  const [radiusLocal, setRadiusLocal] = useState<AppearanceRadius>('medium');
  const [motionLocal, setMotionLocal] = useState(true);
  const [customColorDraft, setCustomColorDraft] = useState(customThemeColor);

  useEffect(() => {
    setCustomColorDraft(customThemeColor);
  }, [customThemeColor]);

  const density = densityProp ?? densityLocal;
  const radius = radiusProp ?? radiusLocal;
  const motionEnabled = motionProp ?? motionLocal;

  const setDensity = (value: AppearanceDensity) => {
    onDensityChange?.(value);
    if (densityProp === undefined) setDensityLocal(value);
  };
  const setRadius = (value: AppearanceRadius) => {
    onRadiusChange?.(value);
    if (radiusProp === undefined) setRadiusLocal(value);
  };
  const setMotionEnabled = (value: boolean) => {
    onMotionEnabledChange?.(value);
    if (motionProp === undefined) setMotionLocal(value);
  };

  const activeHalf =
    themePackageId === 'custom'
      ? getCustomThemeHalf(customThemeColor, resolvedThemeMode)
      : getThemeHalf(themePackageId, resolvedThemeMode);
  const previewRoles = ['primary', 'success', 'warning', 'error', 'danger'] as const;

  const applyCustomColor = (color: string) => {
    const normalized = normalizeCustomThemeColor(color);
    setCustomColorDraft(normalized);
    onCustomThemeColorChange?.(normalized);
    onThemePackageChange('custom');
  };

  return (
    <div className={`tlaic-appearance ${className}`.trim()}>
      {show('language') ? (
        <AppearanceRow
          className="tlaic-appearance-language-panel"
          title={t('settings.appearance.interfaceLanguage')}
        >
          <div className="tlaic-appearance-language-grid">
            {languageCards.map((language) => {
              const option = languageOptions.find((item) => item.value === language.code);
              return (
                <button
                  type="button"
                  className={`tlaic-appearance-language-card${
                    language.code === currentLanguage
                      ? ' tlaic-appearance-language-card-selected'
                      : ''
                  }`}
                  key={language.code}
                  aria-pressed={language.code === currentLanguage}
                  onClick={() => onLanguageChange(language.code)}
                >
                  <span
                    className={`tlaic-appearance-language-tone is-${language.tone}`}
                    aria-hidden="true"
                  >
                    {language.glyph}
                  </span>
                  <span>
                    <strong>{option?.label ?? language.code}</strong>
                    <small>{t(`settings.languages.${language.code}`)}</small>
                  </span>
                  {language.code === currentLanguage ? (
                    <span className="tlaic-appearance-selected-check" aria-hidden="true">
                      <Check size={12} strokeWidth={2.6} />
                    </span>
                  ) : null}
                </button>
              );
            })}
          </div>
        </AppearanceRow>
      ) : null}

      {show('themeMode') ? (
        <AppearanceRow title={t('settings.appearance.themeMode')}>
          <div className="tlaic-appearance-choice-grid tlaic-appearance-theme-choice-grid">
            {themeOptions.map((option) => (
              <button
                key={option.value}
                type="button"
                className={`tlaic-appearance-theme-card is-${option.value}${
                  themeMode === option.value ? ' tlaic-appearance-theme-card-selected' : ''
                }`}
                aria-pressed={themeMode === option.value}
                onClick={() => onThemeModeChange(option.value)}
              >
                <span className="tlaic-appearance-theme-tone" aria-hidden="true" />
                <span>
                  <strong>{t(option.labelKey)}</strong>
                  <small>{t(themeModeHintKey(option.value))}</small>
                </span>
                {themeMode === option.value ? (
                  <span className="tlaic-appearance-selected-check" aria-hidden="true">
                    <Check size={12} strokeWidth={2.6} />
                  </span>
                ) : null}
              </button>
            ))}
          </div>
        </AppearanceRow>
      ) : null}

      {show('themePackage') ? (
        <AppearanceRow title={t('settings.appearance.themePackage')}>
          <div className="tlaic-appearance-theme-package-block">
            <div
              className="tlaic-appearance-theme-package-grid"
              role="group"
              aria-label={t('settings.appearance.themePackage')}
            >
              {listThemePackagesForMode(resolvedThemeMode).map((packageId) => {
                const themePackage = adminThemePackages[packageId];
                const half = getThemeHalf(packageId, resolvedThemeMode);
                const selected = themePackageId === packageId;
                return (
                  <button
                    type="button"
                    key={packageId}
                    className={`tlaic-appearance-theme-package-card${
                      selected ? ' tlaic-appearance-theme-package-card-selected' : ''
                    }`}
                    aria-pressed={selected}
                    onClick={() => onThemePackageChange(packageId as ThemePackageId)}
                  >
                    <span className="tlaic-appearance-theme-package-semantics" aria-hidden="true">
                      {(['primary', 'info', 'success', 'warning', 'error'] as const).map((role) => (
                        <span
                          key={role}
                          className="tlaic-appearance-theme-package-dot"
                          style={{ background: half.semanticBases[role] }}
                        />
                      ))}
                    </span>
                    <span className="tlaic-appearance-theme-package-copy">
                      <strong>{t(themePackage.labelKey)}</strong>
                    </span>
                    {selected ? (
                      <span className="tlaic-appearance-selected-badge" aria-hidden="true">
                        <Check size={13} />
                      </span>
                    ) : null}
                  </button>
                );
              })}
            </div>
            {onCustomThemeColorChange ? (
              <div
                className={`tlaic-appearance-theme-custom${
                  themePackageId === 'custom' ? ' tlaic-appearance-theme-custom-selected' : ''
                }`}
                style={
                  {
                    '--theme-card-primary': normalizeCustomThemeColor(customThemeColor)
                  } as CSSProperties
                }
              >
                <span className="tlaic-appearance-theme-custom-copy">
                  <strong>{t('settings.appearance.customTheme')}</strong>
                  <small>{t('settings.appearance.customThemeHint')}</small>
                </span>
                <span className="tlaic-appearance-theme-package-custom-controls">
                  <label className="tlaic-appearance-color-picker">
                    <span>{t('settings.appearance.customThemePicker')}</span>
                    <input
                      type="color"
                      aria-label={t('settings.appearance.customThemePicker')}
                      value={normalizeCustomThemeColor(customThemeColor)}
                      onInput={(event) => applyCustomColor(event.currentTarget.value)}
                    />
                  </label>
                  <label className="tlaic-appearance-color-hex">
                    <span className="sr-only">{t('settings.appearance.customThemeHex')}</span>
                    <input
                      type="text"
                      aria-label={t('settings.appearance.customThemeHex')}
                      value={customColorDraft}
                      maxLength={7}
                      spellCheck={false}
                      onChange={(event) => {
                        const value = event.target.value;
                        setCustomColorDraft(value);
                        if (/^#[0-9a-f]{6}$/i.test(value)) applyCustomColor(value);
                      }}
                      onBlur={() =>
                        setCustomColorDraft(normalizeCustomThemeColor(customThemeColor))
                      }
                    />
                  </label>
                </span>
                {themePackageId === 'custom' ? (
                  <span className="tlaic-appearance-selected-badge" aria-hidden="true">
                    <Check size={13} />
                  </span>
                ) : null}
              </div>
            ) : null}
            <div className="tlaic-appearance-theme-preview">
              <small>
                {t('settings.appearance.themePreview')} ·{' '}
                {t('settings.appearance.themePreviewDesc', {
                  package:
                    themePackageId === 'custom'
                      ? t('settings.appearance.customTheme')
                      : t(adminThemePackages[themePackageId].labelKey),
                  mode: t(`theme.${resolvedThemeMode}`)
                })}
              </small>
              <span className="tlaic-appearance-theme-preview-swatches">
                <span style={{ background: activeHalf.surfaces.bgLayout }} />
                <span style={{ background: activeHalf.surfaces.bgContainer }} />
                <span style={{ background: activeHalf.surfaces.border }} />
                {previewRoles.map((role) => {
                  const base =
                    role === 'danger'
                      ? fixedDangerBase[resolvedThemeMode]
                      : activeHalf.semanticBases[role];
                  const scale = deriveSemanticScale(base, resolvedThemeMode, activeHalf.surfaces);
                  return (
                    <span key={role} className="tlaic-appearance-theme-preview-pair">
                      <span style={{ background: scale.base }} />
                      <span style={{ background: scale.soft }} />
                    </span>
                  );
                })}
              </span>
            </div>
          </div>
        </AppearanceRow>
      ) : null}

      {show('density') ? (
        <AppearanceRow title={t('settings.appearance.densityTitle')}>
          <div className="tlaic-appearance-choice-grid">
            {(['comfortable', 'default', 'compact'] as AppearanceDensity[]).map((value) => (
              <AppearanceChoice
                key={value}
                selected={density === value}
                icon={
                  value === 'comfortable' ? (
                    <Rows3 size={19} />
                  ) : value === 'default' ? (
                    <FileText size={19} />
                  ) : (
                    <GripVertical size={19} />
                  )
                }
                title={t(`settings.appearance.density.${value}`)}
                onClick={() => setDensity(value)}
              />
            ))}
          </div>
        </AppearanceRow>
      ) : null}

      {show('fontFamily') ? (
        <AppearanceRow title={t('settings.appearance.fontFamily')}>
          <div className="tlaic-appearance-choice-grid">
            {appearanceFontIds.map((id) => {
              const fontPackage = appearanceFontPackages[id];
              return (
                <AppearanceChoice
                  key={id}
                  selected={fontId === id}
                  icon={<Type size={19} />}
                  title={t(fontPackage.labelKey)}
                  style={{ fontFamily: fontPackage.stack }}
                  onClick={() => onFontIdChange(id)}
                />
              );
            })}
          </div>
        </AppearanceRow>
      ) : null}

      {show('fontSize') ? (
        <AppearanceRow title={t('settings.appearance.fontSize')}>
          <div className="tlaic-appearance-slider-row">
            <span>A-</span>
            <Slider
              min={1}
              max={4}
              marks={{
                1: t('settings.appearance.fontSmall'),
                2: t('settings.appearance.fontStandard'),
                3: t('settings.appearance.fontLarge'),
                4: t('settings.appearance.fontExtra')
              }}
              value={fontSize}
              onChange={(value) => onFontSizeChange(value as AppearanceFontSizeLevel)}
            />
            <span>A+</span>
          </div>
        </AppearanceRow>
      ) : null}

      {show('radiusMotion') ? (
        <AppearanceRow title={t('settings.appearance.radiusMotion')}>
          <div className="tlaic-appearance-radius-inline">
            <div className="tlaic-appearance-segment-row tm-option-switch">
              {(['small', 'medium', 'large'] as AppearanceRadius[]).map((value) => (
                <button
                  type="button"
                  aria-pressed={radius === value}
                  className={radius === value ? 'active' : ''}
                  key={value}
                  onClick={() => setRadius(value)}
                >
                  {t(`settings.appearance.radius.${value}`)}
                </button>
              ))}
            </div>
            <div className="tlaic-appearance-motion-inline">
              <span>
                <strong>{t('settings.appearance.motion')}</strong>
              </span>
              <Switch checked={motionEnabled} onChange={setMotionEnabled} />
            </div>
          </div>
        </AppearanceRow>
      ) : null}
    </div>
  );
}

function AppearanceRow({
  className = '',
  title,
  children
}: {
  className?: string;
  title: string;
  children: ReactNode;
}) {
  return (
    <section className={`tlaic-appearance-row-panel ${className}`.trim()}>
      <div className="tlaic-appearance-row">
        <div className="tlaic-appearance-row-heading">
          <strong>{title}</strong>
        </div>
        <div className="tlaic-appearance-row-control">{children}</div>
      </div>
    </section>
  );
}

function AppearanceChoice({
  selected,
  disabled,
  icon,
  title,
  style,
  onClick
}: {
  selected?: boolean;
  disabled?: boolean;
  icon: ReactNode;
  title: string;
  style?: CSSProperties;
  onClick?: () => void;
}) {
  return (
    <button
      type="button"
      className={`tlaic-appearance-choice${selected ? ' tlaic-appearance-choice-selected' : ''}`}
      aria-pressed={selected}
      disabled={disabled}
      style={style}
      onClick={onClick}
    >
      <span className="tlaic-appearance-option-icon">{icon}</span>
      <span>
        <strong>{title}</strong>
      </span>
      {selected && (
        <span className="tlaic-appearance-selected-badge" aria-hidden="true">
          <Check size={13} />
        </span>
      )}
    </button>
  );
}

function themeModeHintKey(theme: ThemeMode) {
  if (theme === 'dark') return 'settings.appearance.themeDarkDesc';
  if (theme === 'light') return 'settings.appearance.themeLightDesc';
  return 'settings.appearance.themeSystemDesc';
}
