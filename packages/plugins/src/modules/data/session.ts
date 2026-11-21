import type { Context } from '@keeco/cordis';
import type { TrustedServicePin } from '@keeco/plugin-platform';
import type { PluginRegistration } from '../../composition/mount.js';

/** Only a session capability contribution. The existing target/ledger bridge performs dispatch.
 * Release digest is independent of the data.query interface version (1.0.0). */
export function dataSessionRegistration(pin: TrustedServicePin): PluginRegistration {
  return {
    id: `data-${pin.id}`,
    name: `${pin.context.component.name}.${pin.context.revisionDigest.slice(7)}`,
    plugin: {
      inject: ['sessionCapabilities'],
      apply(ctx) {
        (
          ctx.get('sessionCapabilities') as { register(ctx: Context, ids: string[]): void }
        ).register(ctx, ['data.query']);
      }
    }
  };
}
