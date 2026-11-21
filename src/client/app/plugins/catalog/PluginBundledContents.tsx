import { interfaceCopy } from '@keeco/shared/interfaceCopy';
import type { ProductDisplayContribution } from '@keeco/shared/pluginUI/catalogDetail';
import './PluginBundledContents.css';

export function PluginBundledContents({ features }: Pick<ProductDisplayContribution, 'features'>) {
  if (!features?.length) return null;
  return (
    <div className="plugin-bundled-contents">
      {features.map(({ icon: Icon, title, description }) => (
        <div key={title} className="plugin-bundled-content">
          <span className="plugin-bundled-content-icon" aria-hidden>
            <Icon size={21} strokeWidth={1.6} />
          </span>
          <div>
            <strong>{interfaceCopy(title)}</strong>
            <p>{interfaceCopy(description)}</p>
          </div>
        </div>
      ))}
    </div>
  );
}
