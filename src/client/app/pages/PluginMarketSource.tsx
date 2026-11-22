import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import { useState } from 'react';
import { Button, Input, Select } from '@keeco/components/basic';
import { apiCommand } from '@keeco/shared/api/client';
import { createClientIdempotencyKey } from '@keeco/shared/api/idempotency';
import { interfaceCopy as copy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import {
  localText,
  type Localized,
  type PluginPackage as Package
} from './pluginLibraryPresentation';
type MarketPlugin = {
  name: string;
  title?: Localized;
  description?: Localized;
  versions: { version: string }[];
};
type Market = { title: Localized; plugins: MarketPlugin[] };

export function PluginMarketSource({
  busy,
  operate,
  install
}: {
  busy: boolean;
  operate: (run: () => Promise<void>) => Promise<void>;
  install: (pkg: Package) => Promise<void>;
}) {
  const language = useInterfaceLanguage();
  const localize = (value?: Localized) => localText(value, language);
  const [indexUrl, setIndexUrl] = useState('');
  const [market, setMarket] = useState<{ url: string; value: Market } | null>(null);
  const [versions, setVersions] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  return (
    <section className="plugin-market-source" aria-label={copy('DSH 插件市场')}>
      {error && (
        <StatusNotice as="p" tone="error" role="alert">
          {error}
        </StatusNotice>
      )}
      <h2>{copy('DSH 插件市场')}</h2>
      <p>{copy('输入市场索引地址，选择插件版本。安装前会检查兼容性。')}</p>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          setError('');
          void operate(async () => {
            const value = await apiCommand<Market>('/api/v1/plugins/markets/dsh/index', {
              indexUrl
            });
            setMarket({ url: indexUrl, value });
            setVersions({});
          });
        }}
      >
        <label>
          {copy('市场索引地址')}
          <Input
            type="url"
            required
            value={indexUrl}
            disabled={busy}
            onChange={(event) => setIndexUrl(event.target.value)}
            placeholder="https://example.com/index.json"
          />
        </label>
        <Button variant="outlined" htmlType="submit" disabled={busy || !indexUrl}>
          {copy('读取市场')}
        </Button>
      </form>
      {market && (
        <>
          <h3>{localize(market.value.title)}</h3>
          <ul className="plugin-library-list">
            {market.value.plugins.map((plugin) => (
              <li key={plugin.name}>
                <div>
                  <strong>{localize(plugin.title) || plugin.name}</strong>
                  <p>{localize(plugin.description)}</p>
                </div>
                <label>
                  {copy('安装版本')}
                  <Select
                    value={versions[plugin.name] ?? plugin.versions[0]?.version}
                    disabled={busy}
                    options={plugin.versions.map((version) => ({
                      label: version.version,
                      value: version.version
                    }))}
                    onChange={(value) =>
                      setVersions((previous) => ({ ...previous, [plugin.name]: value }))
                    }
                  />
                </label>
                <Button
                  disabled={busy}
                  onClick={() =>
                    void operate(async () => {
                      setError('');
                      const result = await apiCommand<{
                        status: string;
                        revision?: Package;
                        findings?: { path: string; code: string; message: string }[];
                      }>('/api/v1/plugins/markets/dsh/imports', {
                        indexUrl: market.url,
                        name: plugin.name,
                        version: versions[plugin.name] ?? plugin.versions[0]?.version,
                        idempotencyKey: createClientIdempotencyKey('dsh-import')
                      });
                      if (result.status !== 'imported' || !result.revision) {
                        const reason = result.findings?.[0];
                        setError(
                          [
                            copy('此插件依赖尚未适配的宿主功能，当前无法安装。'),
                            reason && [reason.path, reason.message].join(' — ')
                          ]
                            .filter(Boolean)
                            .join(' ')
                        );
                        return;
                      }
                      await install(result.revision);
                    })
                  }
                >
                  {copy('安装插件')}
                </Button>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
