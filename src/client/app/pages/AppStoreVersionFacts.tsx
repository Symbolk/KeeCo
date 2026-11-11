import type { AppStoreDetail } from '@keeco/shared/api/appStore';
import { interfaceCopy } from '@keeco/shared/interfaceCopy';
import { appStoreBrowseCategory } from './appStorePresentation';

const hosts = { desktop: '桌面', web: 'Web', mobile: '手机与平板' };
const categories: Record<string, string> = {
  'builtin-app': '内置应用',
  'os-app': '系统应用',
  'external-app': '外部应用',
  all: '独立应用'
};

/** Facts from this published version only; no inferred installation or authorization state. */
export function AppStoreVersionFacts({ detail }: { detail: AppStoreDetail }) {
  const { item, version } = detail;
  const category = appStoreBrowseCategory(detail);
  return (
    <aside className="app-store-version-facts" aria-label={interfaceCopy('应用信息')}>
      <h2>{interfaceCopy('应用信息')}</h2>
      <dl>
        <div>
          <dt>{interfaceCopy('应用类型')}</dt>
          <dd>{interfaceCopy(categories[category] ?? '独立应用')}</dd>
        </div>
        <div>
          <dt>{interfaceCopy('发布者')}</dt>
          <dd>{item.publisherName}</dd>
        </div>
        <div>
          <dt>{interfaceCopy('版本')}</dt>
          <dd>{version.label}</dd>
        </div>
        <div>
          <dt>{interfaceCopy('支持平台')}</dt>
          <dd>
            {version.manifest.hosts.map((host) => interfaceCopy(hosts[host])).join('、') ||
              interfaceCopy('未声明')}
          </dd>
        </div>
      </dl>
    </aside>
  );
}
