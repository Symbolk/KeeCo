import type { ReactNode } from 'react';
import { PromptChoice } from '@keeco/components/basic/PromptChoice';
import { interfaceCopy } from '@keeco/shared/interfaceCopy';
import type { usePluginProductDisplay } from './productPresentation';
import { PluginIdentityIcon } from './PluginIdentityIcon';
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
  return (
    <section className="plugin-scenario-showcase" aria-label={interfaceCopy('使用示例')}>
      <div className="plugin-scenario-examples">
        {examples.map((prompt) => (
          <PromptChoice
            key={prompt}
            label={interfaceCopy('在会话中使用：{{v0}}', { v0: prompt })}
            {...(onTry ? { onChoose: () => onTry(prompt) } : {})}
          >
            <span className="plugin-scenario-text">
              <span className="plugin-scenario-product">
                {product ? <PluginIdentityIcon product={product} /> : identity?.icon}
                {product?.name ?? identity?.name}
              </span>{' '}
              {prompt}
            </span>
          </PromptChoice>
        ))}
      </div>
    </section>
  );
}
