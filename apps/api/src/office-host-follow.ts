import { OfficeServiceError, type OfficeHost } from '@keeco/plugins/builtin/office';

/** Calls follow the Office service currently on the composition, including after a control restart. */
export function followOfficeHost(read: () => OfficeHost | null): OfficeHost {
  return new Proxy({} as OfficeHost, {
    get(_target, prop) {
      if (prop === 'released') {
        const host = read();
        return host == null || host.released;
      }
      const host = read();
      if (!host || host.released) {
        if (prop === 'then') return undefined;
        throw new OfficeServiceError('unavailable', 'Office 插件未启用');
      }
      const value: unknown = Reflect.get(host, prop, host);
      return typeof value === 'function' ? value.bind(host) : value;
    }
  });
}

/** A disabled runtime-control row refuses a fresh Office mount. No row means this host has no control. */
export async function assertOfficeControlEnabled(
  controls: { authorizationSnapshot(key: string): Promise<unknown> } | null
): Promise<void> {
  if (controls && !(await controls.authorizationSnapshot('keeco.office')))
    throw new OfficeServiceError('unavailable', 'Office 插件未启用');
}
