import { setupProviders } from './setup-providers.js';

/** Only match the registered origin and product path, including legacy unversioned bases. */
export function matchSetupProvider(baseUrl?: string) {
  if (!baseUrl) return undefined;
  const base = baseUrl.trim().replace(/\/+$/, '');
  return setupProviders.find((provider) => {
    if (provider.baseUrl === base) return true;
    if (provider.protocol === 'gemini.generate_content')
      return provider.baseUrl === base + '/v1beta';
    return provider.baseUrl === base + '/v1' || provider.baseUrl + '/v1' === base;
  });
}
