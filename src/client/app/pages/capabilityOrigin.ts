import { capabilityOrigins, type CapabilityOrigin } from '@keeco/contracts';
import { interfaceCopy as copy } from '@keeco/shared/interfaceCopy';

/** One origin vocabulary for plugins, agents and skills. The host decides the value. */
const originLabels = {
  builtin: 'KeeCo内置',
  user: '仅用户',
  enterprise: '企业',
  community: '社区'
} as const satisfies Record<CapabilityOrigin, string>;

export function capabilityOriginLabel(origin: CapabilityOrigin) {
  return copy(originLabels[origin]);
}

/** An entry the host has not classified keeps its shipped markers; anything else is the user's. */
export function packageOrigin(pkg: {
  origin?: CapabilityOrigin;
  builtin?: string;
  hostKey?: string;
  command?: string;
}): CapabilityOrigin {
  return pkg.origin ?? (pkg.builtin || pkg.hostKey || pkg.command ? 'builtin' : 'user');
}

/** The origins in catalog order, limited to those present. Labels resolve on each call so they follow the interface language. */
export function presentOriginOptions(origins: Iterable<CapabilityOrigin>) {
  const present = new Set(origins);
  return capabilityOrigins
    .filter((value) => present.has(value))
    .map((value) => ({ value, label: capabilityOriginLabel(value) }));
}
