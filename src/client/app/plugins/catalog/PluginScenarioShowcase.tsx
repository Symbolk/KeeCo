import type { ReactNode } from 'react';
import { PromptChoice } from '@keeco/components/basic/PromptChoice';
import { interfaceCopy } from '@keeco/shared/interfaceCopy';
import type { usePluginProductDisplay } from './productPresentation';
import { PluginIdentityIcon } from './PluginIdentityIcon';
import { authoringIdentity } from '@keeco/shared/assets/logos/capabilities/authoring';
import './PluginScenarioShowcase.css';

export function PluginScenarioShowcase({
  product,
  identity,
  examples,
  onTry
}: {
  product?: ReturnType<typeof usePluginProductDisplay>;
  identity?: { name: string; icon: ReactNode };
  examples: string[];
  onTry?: (prompt: string) => void;
}) {
  if (!examples.length) return null;
  const authoring = authoringIdentity(product);
  return (
    <section
      className={authoring ? 'authoring-plugin-examples' : 'plugin-scenario-showcase'}
      aria-label={interfaceCopy('使用示例')}
    >
      {authoring && <h2>{interfaceCopy('使用示例')}</h2>}
      <div className="plugin-scenario-examples">
        {examples.map((prompt) => (
          <PromptChoice
            key={prompt}
            label={interfaceCopy('在会话中使用：{{v0}}', { v0: prompt })}
            {...(onTry ? { onChoose: () => onTry(prompt) } : {})}
          >
            <span className="plugin-scenario-text">
              {!authoring && (product || identity) && (
                <span className="plugin-scenario-product">
                  {product ? <PluginIdentityIcon product={product} /> : identity?.icon}
                  {product?.name ?? identity?.name}
                </span>
              )}
              {prompt}
            </span>
          </PromptChoice>
        ))}
      </div>
    </section>
  );
}
