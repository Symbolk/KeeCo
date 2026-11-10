import type { Configuration, MacConfiguration, MasConfiguration } from 'electron-builder';

export interface MacStoreProfile {
  platform?: string;
  teamId?: string;
  applicationIdentifier?: string;
  expires: string;
  development: boolean;
  provisionsAllDevices?: boolean;
  devices: string[];
  certificates: string[];
}

export function macProvisioningDeviceId(report: unknown, arch?: string): string;
export function validateMacStoreProfile<T extends MacStoreProfile>(
  profile: T,
  options: { appId: string; development: boolean; now?: number }
): T;
export function configureMacStore(
  config: Configuration & { mac: MacConfiguration },
  options: {
    channel: 'mas' | 'mas-dev';
    buildNumber: string;
    signing: { path: string; identity: string; teamId: string };
    repo: string;
  }
): Configuration & {
  mac: MacConfiguration;
  mas: MasConfiguration & { type: 'development' | 'distribution' };
};
