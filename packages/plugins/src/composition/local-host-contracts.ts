import type { AppConfig } from '@keeco/config';
import type {
  ManagedPluginOffer,
  StandardActor,
  StandardPluginService
} from '@keeco/plugin-platform';
import type { InstalledMcpOwner, InstalledMcpStore } from '@keeco/protocol-mcp';

/** Trusted host capabilities supplied to an admitted plugin contribution. */
export interface LocalMcpConnectionHost {
  owner: InstalledMcpOwner;
  store: InstalledMcpStore;
}

export interface LocalPluginHostPorts {
  config: AppConfig;
  logger: {
    info(fields: object, message: string): void;
    warn(fields: object, message: string): void;
  };
  localMcp(): LocalMcpConnectionHost | undefined;
  service(): StandardPluginService;
}

export interface PluginStdioContribution {
  executables: Readonly<Record<string, { entry: string; args?: readonly string[] }>>;
  /** Packages whose protocol client retains conversation-owned state. */
  sessionPackages: readonly string[];
}

export interface LocalPluginContribution {
  id: string;
  offer: ManagedPluginOffer;
  stdio: PluginStdioContribution;
  start(): Promise<void>;
  restore(actor: StandardActor): Promise<void>;
  stop(): Promise<void>;
}

export type LocalPluginContributionFactory = (
  ports: LocalPluginHostPorts
) => LocalPluginContribution;
