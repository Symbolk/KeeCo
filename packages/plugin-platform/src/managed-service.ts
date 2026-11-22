import type { StandardActor, StandardPackageSupply } from './standard-types.js';
import type { StandardPluginService } from './standard-service.js';

export interface ManagedPluginService {
  catalog: {
    servicePanel: import('@keeco/contracts').PluginServicePanel;
    section: import('@keeco/contracts').PluginCatalogSection;
    purpose: import('@keeco/contracts').PluginDeclaration['purpose'];
  };
  previousDigests: ReadonlySet<string>;
  status(actor: StandardActor): Promise<{ view: import('@keeco/contracts').PluginServiceView }>;
  start(
    actor: StandardActor,
    installation: Awaited<ReturnType<StandardPluginService['install']>>
  ): Promise<{ server: object } | { code: string; status: number }>;
}

export interface ManagedPluginOffer {
  key: string;
  agentPlugin: StandardPackageSupply;
  managedService?: ManagedPluginService;
  scope(actor: StandardActor): Promise<'tenant' | 'user'>;
}
