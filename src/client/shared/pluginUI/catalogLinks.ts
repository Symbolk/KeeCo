export function capabilityHref(
  params: URLSearchParams,
  values: Record<string, string | null>,
  pathname = '/market'
) {
  const next = new URLSearchParams(params);
  for (const [key, value] of Object.entries(values)) {
    if (value) next.set(key, value);
    else next.delete(key);
  }
  return `${pathname}${next.size ? `?${next}` : ''}`;
}

export function pluginMemberHref(
  packageKey: string,
  panel: 'skill' | 'mcp' | 'sharing' | 'agent' | 'workflow',
  selection: {
    member?: string | null | undefined;
    installation?: string | null | undefined;
    digest?: string | undefined;
    packageId?: string | null;
  } = {}
) {
  const params = new URLSearchParams({ plugin: packageKey, panel });
  for (const [key, value] of Object.entries(selection)) if (value) params.set(key, value);
  return '/market/plugins?' + params;
}

export function registeredMcpHref(installation: string, member: string) {
  return '/market/mcp?' + new URLSearchParams({ manage: JSON.stringify([installation, member]) });
}
