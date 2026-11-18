import { Link, useLocation } from 'react-router-dom';
import { hasMobileNativeCarrier } from '@keeco/shared/api/mobileNativeTransport';
import { linKeeMemWorkspaceHref } from '@keeco/plugins/builtin/memory/public';
import { ProductTags } from '@keeco/components/basic/ProductTags';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { capabilityMarks } from '@keeco/shared/assets/logos/capabilities';
import type { LingjiEntry } from './pluginProductTags';
import './plugin-ui.css';

export function LingjiPreview({
  entry,
  directory = false
}: {
  entry: LingjiEntry;
  directory?: boolean;
}) {
  useInterfaceLanguage();
  const location = useLocation();
  const memoryPage = directory && entry.key === 'memory' && !hasMobileNativeCarrier();
  const content = (
    <>
      <span aria-hidden>
        <img
          className="capability-mark"
          src={capabilityMarks[entry.key]}
          width={32}
          height={32}
          alt=""
        />
      </span>
      {directory ? (
        <div className="application-row-copy">
          <span className="application-row-title">
            <strong>{interfaceCopy(entry.name)}</strong>
            <span className="plugin-catalog-status">
              {interfaceCopy(memoryPage ? '独立记忆库' : '当前环境未提供')}
            </span>
          </span>
          <span className="plugin-card-tags">
            <ProductTags tags={['lingji-zone']} />
          </span>
        </div>
      ) : (
        <div>
          <strong>{interfaceCopy(entry.name)}</strong> <ProductTags tags={['lingji']} />
          <p>{interfaceCopy('当前环境未提供')}</p>
        </div>
      )}
    </>
  );
  return memoryPage ? (
    <Link
      to={linKeeMemWorkspaceHref()}
      state={{ pluginCatalogSearch: location.search }}
      className="lingji-preview"
    >
      {content}
    </Link>
  ) : (
    <div className="lingji-preview">{content}</div>
  );
}
