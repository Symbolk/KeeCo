import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppearanceSettings } from './AppearanceSettings';

function renderAppearance(overrides: Partial<ComponentProps<typeof AppearanceSettings>> = {}) {
  const onThemePackageChange = vi.fn();
  const onCustomThemeColorChange = vi.fn();
  render(
    <AppearanceSettings
      sections={['themePackage']}
      currentLanguage="zh-CN"
      onLanguageChange={vi.fn()}
      themeMode="light"
      resolvedThemeMode="light"
      themePackageId="default"
      customThemeColor="#7c3aed"
      onThemeModeChange={vi.fn()}
      onThemePackageChange={onThemePackageChange}
      onCustomThemeColorChange={onCustomThemeColorChange}
      fontId="yahei"
      onFontIdChange={vi.fn()}
      fontSize={2}
      onFontSizeChange={vi.fn()}
      {...overrides}
    />
  );
  return { onThemePackageChange, onCustomThemeColorChange };
}

describe('AppearanceSettings custom theme color', () => {
  afterEach(cleanup);

  it('applies colors selected from the native color picker', () => {
    const { onThemePackageChange, onCustomThemeColorChange } = renderAppearance();

    fireEvent.input(screen.getByLabelText('打开主题取色器'), {
      target: { value: '#123456' }
    });

    expect(onCustomThemeColorChange).toHaveBeenCalledWith('#123456');
    expect(onThemePackageChange).toHaveBeenCalledWith('custom');
  });

  it('keeps the custom color control outside the preset theme grid', () => {
    renderAppearance();
    const presets = screen.getByRole('group', { name: '色彩主题' });

    expect(within(presets).queryByLabelText('打开主题取色器')).toBeNull();
    expect(screen.getByLabelText('打开主题取色器')).toBeTruthy();
    expect(screen.getByLabelText('主题颜色 HEX 值')).toBeTruthy();
  });

  it('applies only complete hex values from the text input', () => {
    const { onThemePackageChange, onCustomThemeColorChange } = renderAppearance();
    const input = screen.getByLabelText('主题颜色 HEX 值');

    fireEvent.change(input, { target: { value: '#12' } });
    expect(onCustomThemeColorChange).not.toHaveBeenCalled();
    expect(onThemePackageChange).not.toHaveBeenCalled();

    fireEvent.change(input, { target: { value: '#12A4EF' } });
    expect(onCustomThemeColorChange).toHaveBeenCalledWith('#12a4ef');
    expect(onThemePackageChange).toHaveBeenCalledWith('custom');
  });
});
