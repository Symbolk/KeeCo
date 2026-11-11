import type { AppStoreManifest } from '@keeco/contracts';
import { interfaceCopy } from '@keeco/shared/interfaceCopy';

const kinds = { agent: '智能体', skill: '技能', workflow: '工作流', model: '模型', plugin: '插件' };
const actions = { open: '打开', 'use-in-session': '在会话中使用', run: '运行', configure: '配置' };
const copy = (text: string) => interfaceCopy(text);

/** Version references describe delivery, not ownership, grants, or current installed versions. */
export function AppStoreCompositionDetails({ manifest }: { manifest: AppStoreManifest }) {
  if (manifest.schemaVersion !== 2)
    return (
      <section className="app-store-section" aria-label={copy('组成与依赖')}>
        <h2>{copy('组成与依赖')}</h2>
        <p>{copy('此版本未提供独立的组件清单，不根据应用名称推断其内部实现。')}</p>
        {!!manifest.dependencies?.length && (
          <ul className="app-store-definition-list">
            {manifest.dependencies.map((entry) => (
              <li key={`${entry.itemId}/${entry.versionId}`}>
                <strong>{copy('依赖应用')}</strong>
                <span>
                  {copy('应用')} · <code>{entry.itemId}</code>
                </span>
                <span>
                  {copy('版本')} · <code>{entry.versionId}</code>
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    );
  const { composition } = manifest;
  return (
    <div className="app-store-composition-detail">
      <section className="app-store-section" aria-label={copy('包含的组件')}>
        <h2>{copy('包含的组件')}</h2>
        <ul className="app-store-definition-list">
          {composition.provides.map((entry) => (
            <li key={entry.key}>
              <strong>{entry.key}</strong>
              <span>{copy(kinds[entry.kind])}</span>
              <code>
                {entry.locator.kind === 'artifact-path' ? entry.locator.path : entry.locator.symbol}
              </code>
            </li>
          ))}
          {composition.contains.map((entry) => (
            <li key={entry.key}>
              <strong>{entry.key}</strong>
              <span>{copy('随应用交付的版本引用')}</span>
              <span>
                {copy('应用')} · <code>{entry.itemId}</code>
              </span>
              <span>
                {copy('版本')} · <code>{entry.versionId}</code>
              </span>
            </li>
          ))}
        </ul>
      </section>
      <section className="app-store-section" aria-label={copy('依赖应用')}>
        <h2>{copy('依赖应用')}</h2>
        {composition.requires.length ? (
          <ul className="app-store-definition-list">
            {composition.requires.map((entry) => (
              <li key={`${entry.itemId}/${entry.versionId}`}>
                <span>
                  {copy('应用')} · <code>{entry.itemId}</code>
                </span>
                <span>
                  {copy('版本')} · <code>{entry.versionId}</code>
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p>{copy('此版本未声明应用依赖。')}</p>
        )}
      </section>
      <section className="app-store-section" aria-label={copy('使用的来源与资源')}>
        <h2>{copy('使用的来源与资源')}</h2>
        <p>{copy('以下声明不自动安装应用，也不授予账号或资源访问权限。')}</p>
        {composition.uses.length ? (
          <ul className="app-store-definition-list">
            {composition.uses.map((entry) => (
              <li key={entry.key}>
                <strong>{entry.key}</strong>
                <span>{copy(entry.kind === 'source' ? '数据来源' : '资源')}</span>
                <code>{entry.capabilityKey}</code>
              </li>
            ))}
          </ul>
        ) : (
          <p>{copy('此版本未声明来源或资源要求。')}</p>
        )}
      </section>
      <section className="app-store-section" aria-label={copy('使用入口')}>
        <h2>{copy('使用入口')}</h2>
        {composition.entrypoints.length ? (
          <ul className="app-store-definition-list">
            {composition.entrypoints.map((entry) => (
              <li key={entry.key}>
                <strong>{copy(actions[entry.action])}</strong>
                <span>{entry.componentKey}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p>{copy('此版本未声明使用入口。')}</p>
        )}
        <p>{copy('入口是否可用由实际宿主、安装状态与授权共同决定。')}</p>
      </section>
    </div>
  );
}
