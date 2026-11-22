/** Composition edge: memory connection controls must work before activation.
 * Product interpretation stays in the plugin; installation and credentials stay with the host. */
export {
  memoryCatalogRefreshKeys as catalogRefreshKeys,
  memoryCatalogConnection as catalogConnectionPresentation,
  memoryMcpPresentation as catalogMcpPresentation,
  memoryMemberIdentity as catalogMemberIdentity,
  memoryCatalogSelection as catalogPackageSelection,
  memoryHiddenCatalogPackages as catalogHiddenPackages,
  memoryRegistryWorkspace as catalogRegistryWorkspace
} from '@keeco/plugins/memory/client/catalogManagement';
