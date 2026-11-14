import { ProductTags } from '@keeco/components/basic/ProductTags';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { SpectrumIcon } from '@keeco/shared/icons/SpectrumIcon';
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
  const memory = entry.key === 'memory-engine';
  return (
    <div className="lingji-preview">
      <span aria-hidden>
        <SpectrumIcon
          name={memory ? 'memory' : 'plugin'}
          fitArtwork={directory}
          className="capability-mark"
          size={32}
        />
      </span>
      {directory ? (
        <div className="application-row-copy">
          <span className="application-row-title">
            <strong>{interfaceCopy(entry.name)}</strong>
            <span className="plugin-catalog-status">
              {interfaceCopy(memory ? '尚未接入' : '当前环境未提供')}
            </span>
          </span>
          <span className="plugin-card-tags">
            <ProductTags tags={['lingji']} />
          </span>
        </div>
      ) : (
        <div>
          <strong>{interfaceCopy(entry.name)}</strong> <ProductTags tags={['lingji']} />
          <p>{interfaceCopy(memory ? '尚未接入' : '当前环境未提供')}</p>
        </div>
      )}
    </div>
  );
}
