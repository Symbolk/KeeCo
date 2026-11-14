import type { PluginComponentBinding } from '@keeco/contracts';
import type { MobileDeviceAction } from '@keeco/contracts/mobile-device';
import type { TrustedDeviceFacility } from '../src/trusted-device.js';
import type { TrustedPluginRegistry } from './trusted-plugin-registry.js';

export type DeviceBundleAdmission = (
  action: MobileDeviceAction,
  expected?: PluginComponentBinding
) => Promise<() => Promise<void>>;

/** Distinct OS contributions share the real native facility, while each job
 * retains the exact installation/control/resource that admitted its action. */
export async function registerDeviceBundles(
  plugins: TrustedPluginRegistry,
  facility: TrustedDeviceFacility,
  active: () => boolean
): Promise<DeviceBundleAdmission> {
  const describe = () => {
    if (!active()) throw new Error('device_plugin_unavailable');
    const reply = JSON.parse(facility.call('describe', '{}'));
    if (reply.error || !Array.isArray(reply.value?.actions))
      throw new Error('device_plugin_unavailable');
    return reply.value.actions as string[];
  };
  const domainOf = (action: string) =>
    action.startsWith('media.') || action.startsWith('photo.')
      ? 'photos'
      : action.startsWith('contact.')
        ? 'contacts'
        : action.startsWith('calendar.')
          ? 'calendar'
          : action.startsWith('sms.')
            ? 'sms'
            : action.startsWith('file.')
              ? 'files'
              : 'device-actions';
  const hosts = new Map<string, Awaited<ReturnType<TrustedPluginRegistry['register']>>>();
  for (const domain of [
    'photos',
    'contacts',
    'calendar',
    'sms',
    'files',
    'device-actions'
  ] as const) {
    if (!describe().some((action) => domainOf(action) === domain)) continue;
    hosts.set(
      domain,
      await plugins.register(domain, {
        active,
        capabilities: describe()
          .filter((action) => domainOf(action) === domain)
          .map((action) => 'device.' + action),
        destination: '本机系统界面',
        async probe() {
          if (!describe().some((action) => domainOf(action) === domain))
            throw new Error('device_plugin_unavailable');
        }
      })
    );
  }
  return async (action, expected) => {
    const host = hosts.get(domainOf(action));
    if (!host || !describe().includes(action)) throw new Error('device_plugin_unavailable');
    const use = await host.current();
    if (expected && JSON.stringify(expected) !== JSON.stringify(use.binding))
      throw new Error('device_plugin_changed');
    const pin = JSON.stringify(use.binding),
      ownerId = use.live.ownerId,
      deviceId = use.live.deviceId;
    return async () => {
      if (!describe().includes(action)) throw new Error('device_plugin_unavailable');
      const current = await host.current();
      if (
        current.live.ownerId !== ownerId ||
        current.live.deviceId !== deviceId ||
        JSON.stringify(current.binding) !== pin
      )
        throw new Error('device_plugin_changed');
    };
  };
}
