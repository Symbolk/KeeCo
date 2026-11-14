import type { TrustedPluginRegistry } from './trusted-plugin-registry.js';
import {
  deviceExecutionDescriptionSchema,
  parseDeviceExecutionJson,
  type TrustedDeviceExecutionFacility
} from '../src/trusted-device-execution.js';

/** The original native incarnation and OS permissions remain independent of
 * the Bundle installation. Reopening native access never re-enables a stop. */
export async function openTrustedDevicePlugin(input: {
  plugins: TrustedPluginRegistry;
  facility: TrustedDeviceExecutionFacility;
  active(): boolean;
}) {
  const probe = () => {
    if (!input.active()) throw new Error('device_plugin_disposed');
    const description = deviceExecutionDescriptionSchema.parse(
      parseDeviceExecutionJson(input.facility.describe())
    );
    if (
      (!description.capabilities.available && !description.readQueries) ||
      description.capabilities.permissionStates.some(
        (permission) => !['granted', 'not_applicable'].includes(permission.state)
      )
    )
      throw new Error('device_execution_unavailable');
    return description;
  };
  const host = await input.plugins.register('computer', {
    destination: '本机设备操作',
    active: input.active,
    probe: async () => {
      probe();
    }
  });
  let incarnation: string | undefined;
  return {
    service: input.plugins.service,
    store: input.plugins.store,
    declarations: input.plugins.declarations,
    async current(capability?: string) {
      const native = probe();
      if (incarnation && incarnation !== native.incarnation)
        throw new Error('device_plugin_authority_changed');
      const scope = await host.scope(capability);
      if (probe().incarnation !== native.incarnation)
        throw new Error('device_plugin_authority_changed');
      incarnation = native.incarnation;
      return scope;
    },
    resetNative() {
      incarnation = undefined;
    }
  };
}
