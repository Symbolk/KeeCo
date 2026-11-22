/** Native and MCP editions use different protocols; do not mix their implicit session guides. */
export function appweaveSessionPolicy(packageKey: string) {
  if (!['appweave', '@keeco/bundle-appweave', 'appweave-mcp'].includes(packageKey))
    return undefined;
  return {
    family: 'appweave-interface',
    requiresExplicitSelection: packageKey === 'appweave'
  };
}
