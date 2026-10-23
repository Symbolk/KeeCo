import { act, render, screen, cleanup } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { I18nextProvider } from 'react-i18next';
import { setupI18n } from './i18n';
import { assetDisplayView, useAssetDisplay } from './assetLocalization';
import { presentCall } from '../app/session/callPresentation';

const asset = {
  id: 'stable-key',
  name: { zh: '项目文件', en: 'Project files' },
  description: { zh: '浏览目录', en: 'Browse directories' }
};
afterEach(cleanup);

describe('localized asset presentation', () => {
  it('switches live without modifying the raw cached asset or its identity', async () => {
    const i18n = setupI18n();
    await i18n.changeLanguage('zh-CN');
    function Asset() {
      const localize = useAssetDisplay();
      const view = localize(asset);
      return (
        <div>
          {view.name} · {view.description}
        </div>
      );
    }
    render(
      <I18nextProvider i18n={i18n}>
        <Asset />
      </I18nextProvider>
    );
    expect(screen.getByText('项目文件 · 浏览目录')).toBeTruthy();
    await act(async () => {
      await i18n.changeLanguage('en-US');
    });
    expect(screen.getByText('Project files · Browse directories')).toBeTruthy();
    expect(asset.name).toEqual({ zh: '项目文件', en: 'Project files' });
    expect(assetDisplayView(asset, 'en-US').id).toBe('stable-key');
    expect(
      assetDisplayView(
        { name: { zh: 'Legacy' }, description: { en: 'New English description' } },
        'en-US'
      )
    ).toMatchObject({ description: 'New English description' });
  });

  it('renders historical call metadata in either language without resolving a live catalog', () => {
    const payload = {
      tool: 'project.files.list',
      status: 'succeeded',
      toolDisplay: { provider: 'Project', operation: 'list', ...asset }
    };
    // Only the supported metadata fields belong to a persisted snapshot.
    const { id: _id, ...display } = payload.toolDisplay;
    expect(presentCall({ ...payload, toolDisplay: display }, 'en-US').label).toBe('Project files');
    expect(presentCall({ ...payload, toolDisplay: display }, 'zh-CN').label).toBe('项目文件');
  });
});
