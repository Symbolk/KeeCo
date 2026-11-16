// Editable masters: https://www.figma.com/design/BOyoaVm2Ngjd4HhZpZ1AVk?node-id=2-41
import agentCreator from './agent-creator.svg';
import agentOptimizer from './agent-optimizer.svg';
import skillCreator from './skill-creator.svg';
import skillOptimizer from './skill-optimizer.svg';

const plugins = new Map([
  ['agent-creator', { mark: agentCreator, command: '/agent-creator' }],
  ['agent-optimizer', { mark: agentOptimizer, command: '/agent-optimize' }],
  ['skill-creator', { mark: skillCreator, command: '/skill-creator' }],
  ['skill-optimizer', { mark: skillOptimizer, command: '/skill-optimize' }]
]);

/** An imported package may have the same name; only KeeCo's bundled identity owns the mark. */
export function authoringIdentity(product?: { sourceNamespace: string; packageKey: string }) {
  return product?.sourceNamespace === 'bundled' ? plugins.get(product.packageKey) : undefined;
}
