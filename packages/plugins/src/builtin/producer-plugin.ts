import type { Context } from '@keeco/cordis';
import type { PluginObject } from '@keeco/plugin-metadata';

/** Each activation owns its cancellation signal. A later enable cannot revive an old call. */
declare module '@keeco/cordis' {
  interface Context {
    'knowledge-subscription': { readonly signal: AbortSignal };
    klein: { readonly signal: AbortSignal };
    appweave: { readonly signal: AbortSignal };
  }
}

export function createProducerPlugin(
  name: 'appweave' | 'klein' | 'knowledge-subscription',
  capabilities: readonly string[],
  instructions: string,
  activate: () => () => Promise<void>,
  sessionConfig?: PluginObject['Config']
): PluginObject {
  return {
    name: `keeco-${name}`,
    provide: [name],
    apply(ctx) {
      const controller = new AbortController();
      const close = activate();
      ctx.provide(name, { signal: controller.signal });
      ctx.effect(() => () => {
        controller.abort();
        return close();
      });
    },
    session: {
      capabilities,
      plugin: {
        name: `${name}-session`,
        ...(sessionConfig ? { Config: sessionConfig } : {}),
        inject: ['sessionCapabilities', 'systemPrompt'],
        apply(ctx) {
          const host = ctx.get('sessionCapabilities') as {
            register(ctx: Context, ids: readonly string[]): void;
          };
          host.register(ctx, capabilities);
          ctx.systemPrompt.section({
            name: `${name}:workflow`,
            order: ctx.systemPrompt.getSectionOrder('MCP_SERVERS'),
            interpolate: false,
            text: instructions
          });
        }
      }
    }
  };
}
