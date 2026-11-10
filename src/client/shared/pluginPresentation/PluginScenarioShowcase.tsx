import { Button } from '@keeco/components/basic';
import { interfaceCopy } from '@keeco/shared/interfaceCopy';
import { ArrowUpRight } from 'lucide-react';
import type { usePluginProductDisplay } from './productPresentation';
import { PluginIdentityIcon } from './PluginIdentityIcon';
import './PluginScenarioShowcase.css';

export function PluginScenarioShowcase({
  product,
  examples,
  onTry
}: {
  product: ReturnType<typeof usePluginProductDisplay>;
  examples: string[];
  onTry?: (prompt: string) => void;
}) {
  if (!examples.length) return null;
  return (
    <section className="plugin-scenario-showcase" aria-label={interfaceCopy('使用示例')}>
      <div className="plugin-scenario-examples">
        {examples.map((prompt) => {
          const content = (
            <>
              <span className="plugin-scenario-text">
                <span className="plugin-scenario-product">
                  <PluginIdentityIcon product={product} />
                  {product.name}
                </span>{' '}
                {prompt}
              </span>
              {onTry && (
                <span className="plugin-scenario-arrow" aria-hidden>
                  <ArrowUpRight size={18} />
                </span>
              )}
            </>
          );
          return onTry ? (
            <Button
              key={prompt}
              htmlType="button"
              onClick={() => onTry(prompt)}
              aria-label={interfaceCopy('在会话中使用：{{v0}}', { v0: prompt })}
            >
              {content}
            </Button>
          ) : (
            <div key={prompt} className="plugin-scenario-example">
              {content}
            </div>
          );
        })}
      </div>
    </section>
  );
}
