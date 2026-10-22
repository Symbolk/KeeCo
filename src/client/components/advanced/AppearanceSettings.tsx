import { ColorInput, Input, Select, Switch } from '@keeco/components/basic';
import { Check, Monitor, Moon, Sun } from 'lucide-react';
import { useEffect, useState, useId, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import {
  appearanceFontIds,
  appearanceFontSizeLevels,
  resolveAppearanceFontSizePx,
  appearanceFontPackages,
  type AppearanceDensity,
  type AppearanceFontId,
  type AppearanceFontSizeLevel,
  type AppearanceRadius
} from '../../shared/appearanceTypography';
import { languageOptions, type LanguageCode } from '../../shared/i18n';
import {
  adminThemePackages,
  getThemeHalf,
  listThemePackagesForMode,
  normalizeCustomThemeColor,
  themeOptions,
  type ResolvedThemeMode,
  type ThemeMode,
  type ThemeSelectionId
} from '../../shared/theme';
import './AppearanceSettings.css';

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
  children?: ReactNode;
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
  className = '',
  children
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
          title={t('settings.appearance.interfaceLanguage')}
          description={t('settings.appearance.interfaceLanguageDesc')}
        >
          <Select
            aria-label={t('settings.appearance.interfaceLanguage')}
            value={currentLanguage}
            options={languageOptions}
            onChange={onLanguageChange}
            {...appearanceSelectProps}
          />
        </AppearanceRow>
      ) : null}

      {show('themeMode') ? (
        <AppearanceRow
          title={t('settings.appearance.themeMode')}
          description={t('settings.appearance.themeModeDesc')}
          className="tlaic-appearance-mode-panel"
        >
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
                <span className="tlaic-appearance-theme-tone" aria-hidden="true">
                  {option.value === 'dark' ? (
                    <Moon size={20} />
                  ) : option.value === 'light' ? (
                    <Sun size={20} />
                  ) : (
                    <Monitor size={20} />
                  )}
                </span>
                <span>
                  <strong>{t(option.labelKey)}</strong>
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
        <AppearanceRow
          title={t('settings.appearance.themePackage')}
          description={t('settings.appearance.themePackageHint')}
        >
          <div className="tlaic-appearance-color-controls">
            <Select
              aria-label={t('settings.appearance.themePackage')}
              value={themePackageId}
              onChange={onThemePackageChange}
              options={[
                ...listThemePackagesForMode(resolvedThemeMode).map((id) => ({
                  value: id,
                  label: (
                    <span className="tlaic-appearance-color-option">
                      <span
                        aria-hidden="true"
                        style={{
                          background: getThemeHalf(id, resolvedThemeMode).semanticBases.primary
                        }}
                      />
                      {t(adminThemePackages[id].labelKey)}
                    </span>
                  )
                })),
                ...(onCustomThemeColorChange
                  ? [{ value: 'custom' as const, label: t('settings.appearance.customTheme') }]
                  : [])
              ]}
              {...appearanceSelectProps}
            />
            {onCustomThemeColorChange && themePackageId === 'custom' ? (
              <div className="tlaic-appearance-theme-package-custom-controls">
                <ColorInput
                  aria-label={t('settings.appearance.customThemePicker')}
                  value={normalizeCustomThemeColor(customThemeColor)}
                  onChange={applyCustomColor}
                />
                <Input
                  aria-label={t('settings.appearance.customThemeHex')}
                  value={customColorDraft}
                  maxLength={7}
                  spellCheck={false}
                  onChange={(event) => {
                    const value = event.target.value;
                    setCustomColorDraft(value);
                    if (/^#[0-9a-f]{6}$/i.test(value)) applyCustomColor(value);
                  }}
                  onBlur={() => setCustomColorDraft(normalizeCustomThemeColor(customThemeColor))}
                />
              </div>
            ) : null}
          </div>
        </AppearanceRow>
      ) : null}

      {show('density') ? (
        <AppearanceRow
          title={t('settings.appearance.densityTitle')}
          description={t('settings.appearance.densityDesc')}
        >
          <Select
            aria-label={t('settings.appearance.densityTitle')}
            value={density}
            onChange={setDensity}
            options={(['comfortable', 'default', 'compact'] as AppearanceDensity[]).map(
              (value) => ({ value, label: t(`settings.appearance.density.${value}`) })
            )}
            {...appearanceSelectProps}
          />
        </AppearanceRow>
      ) : null}
      {show('fontFamily') ? (
        <AppearanceRow
          title={t('settings.appearance.fontFamily')}
          description={t('settings.appearance.fontFamilyDesc')}
        >
          <Select
            aria-label={t('settings.appearance.fontFamily')}
            value={fontId}
            onChange={onFontIdChange}
            options={appearanceFontIds.map((value) => ({
              value,
              label: (
                <span style={{ fontFamily: appearanceFontPackages[value].stack }}>
                  {t(appearanceFontPackages[value].labelKey)}
                </span>
              )
            }))}
            {...appearanceSelectProps}
          />
        </AppearanceRow>
      ) : null}
      {show('fontSize') ? (
        <AppearanceRow
          title={t('settings.appearance.fontSize')}
          description={t('settings.appearance.fontSizeDesc')}
        >
          <Select
            aria-label={t('settings.appearance.fontSize')}
            value={fontSize}
            onChange={onFontSizeChange}
            options={appearanceFontSizeLevels.map((value) => ({
              value,
              label: `${t(`settings.appearance.${['fontSmall', 'fontStandard', 'fontLarge', 'fontExtra'][value - 1]}`)} · ${resolveAppearanceFontSizePx(value)} px`
            }))}
            {...appearanceSelectProps}
          />
        </AppearanceRow>
      ) : null}
      {show('radiusMotion') ? (
        <>
          <AppearanceRow
            title={t('settings.appearance.radiusSize')}
            description={t('settings.appearance.radiusSizeDesc')}
          >
            <Select
              aria-label={t('settings.appearance.radiusSize')}
              value={radius}
              onChange={setRadius}
              options={(['small', 'medium', 'large'] as AppearanceRadius[]).map((value) => ({
                value,
                label: t(`settings.appearance.radius.${value}`)
              }))}
              {...appearanceSelectProps}
            />
          </AppearanceRow>
          <AppearanceRow
            title={t('settings.appearance.motion')}
            description={t('settings.appearance.motionDesc')}
          >
            <Switch
              aria-label={t('settings.appearance.motion')}
              checked={motionEnabled}
              onChange={setMotionEnabled}
            />
          </AppearanceRow>
        </>
      ) : null}
      {children}
    </div>
  );
}

export const appearanceSelectProps = {
  virtual: false,
  variant: 'filled' as const,
  className: 'tlaic-appearance-select',
  getPopupContainer: () => document.body,
  styles: { popup: { root: { zIndex: 1800 } } }
};

export function AppearanceRow({
  id,
  className = '',
  title,
  description,
  children
}: {
  id?: string;
  className?: string;
  title: string;
  description?: string;
  children: ReactNode;
}) {
  const descriptionId = useId();
  return (
    <section
      id={id}
      className={`tlaic-appearance-row-panel ${className}`.trim()}
      aria-label={title}
      aria-describedby={description ? descriptionId : undefined}
    >
      <div className="tlaic-appearance-row">
        <div className="tlaic-appearance-row-heading">
          <strong>{title}</strong>
          {description ? <small id={descriptionId}>{description}</small> : null}
        </div>
        <div className="tlaic-appearance-row-control">{children}</div>
      </div>
    </section>
  );
}
