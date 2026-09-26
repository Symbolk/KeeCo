/** Server-side release projection shared by admitted and standard packages. */
export function projectDisplay(
  sourceNamespace: string,
  packageKey: string,
  release: Record<string, unknown>,
  releaseId: string,
  releaseDigest: string,
  publishedAt = new Date().toISOString()
): Record<string, unknown> {
  const product = (release['product'] as Record<string, unknown>) ?? {};
  return {
    schemaVersion: 'tlaic.plugin.display/v1',
    product: {
      sourceNamespace,
      packageKey,
      name: typeof product['name'] === 'string' ? product['name'] : packageKey,
      summary: typeof product['summary'] === 'string' ? product['summary'] : '',
      publisher: typeof product['publisher'] === 'string' ? product['publisher'] : 'KeeCo',
      publisherOrigin: product['publisherOrigin'] === 'third-party' ? 'third-party' : 'first-party',
      distributionSource: 'enterprise',
      delivery: typeof product['delivery'] === 'string' ? product['delivery'] : 'remote',
      sceneTags: Array.isArray(product['sceneTags']) ? product['sceneTags'] : [],
      contracts: Array.isArray(product['contracts']) ? product['contracts'] : []
    },
    release: {
      sourceNamespace,
      releaseId,
      releaseDigest,
      version: typeof release['version'] === 'string' ? release['version'] : '1',
      protocol: typeof product['protocol'] === 'string' ? product['protocol'] : 'http',
      delivery: typeof product['delivery'] === 'string' ? product['delivery'] : 'remote',
      compatibility: {},
      permissionSummary: [],
      publishedAt,
      catalogOnly: true
    },
    context: { kind: 'enterprise', admission: 'listed', installation: 'not-installed' },
    actions: [
      {
        code: 'install',
        executable: false,
        blockers: ['standard_package_binding_unavailable'],
        targetRef: releaseDigest
      }
    ]
  };
}
