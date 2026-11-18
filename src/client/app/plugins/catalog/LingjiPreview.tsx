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
  return (
    <div className="lingji-preview">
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
            <span className="plugin-catalog-status">{interfaceCopy('当前环境未提供')}</span>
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
    </div>
  );
}
