import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import updaterModule from 'electron-updater';
import { GenericProvider } from 'electron-updater/out/providers/GenericProvider.js';
import type { AppUpdater } from 'electron-updater';
import type { ProviderRuntimeOptions } from 'electron-updater/out/providers/Provider.js';
import { DesktopUpdateController } from './update-controller.js';
import {
  fetchUpdateFeed,
  parseUpdateConfig,
  verifyUpdateFeed,
  type DesktopUpdateConfig
} from './update-feed.js';
import type { DesktopUpdateSnapshot } from './protocol.js';
import { manualUpdatePort } from './manual-update.js';

interface SignedProviderOptions {
  config: DesktopUpdateConfig;
}

export class SignedUpdateProvider extends GenericProvider {
  private readonly options: SignedProviderOptions;
  constructor(value: unknown, updater: AppUpdater, runtime: ProviderRuntimeOptions) {
    const options = value as SignedProviderOptions;
    super({ provider: 'generic', url: new URL('.', options.config.feedUrl).href }, updater, {
      ...runtime,
      isUseMultipleRangeRequest: false
    });
    this.options = options;
  }
  override async getLatestVersion() {
    return verifyUpdateFeed(
      await fetchUpdateFeed(this.options.config.feedUrl),
      this.options.config
    );
  }
}

export async function createDesktopUpdates(options: {
  currentVersion: string;
  packaged: boolean;
  acceptance: boolean;
  appleStore?: boolean;
  resources: string;
  changed: (state: DesktopUpdateSnapshot) => void;
  prepareInstall: () => Promise<void>;
  recoverInstall: () => Promise<void>;
  openDownload: (url: string) => Promise<void>;
}): Promise<DesktopUpdateController> {
  let updater: AppUpdater | null = null;
  let reason: string | null = options.appleStore
    ? 'update_managed_by_apple'
    : 'update_development_build';
  if (options.packaged && !options.acceptance && !options.appleStore) {
    try {
      const config = parseUpdateConfig(
        JSON.parse(await readFile(join(options.resources, 'desktop-update.json'), 'utf8')),
        process.platform,
        process.arch
      );
      updater = updaterModule.autoUpdater;
      updater.autoDownload = false;
      updater.autoInstallOnAppQuit = false;
      updater.autoRunAppAfterInstall = true;
      updater.allowPrerelease = config.channel === 'beta';
      updater.allowDowngrade = false;
      updater.disableWebInstaller = true;
      updater.disableDifferentialDownload = false;
      updater.logger = null;
      const provider = {
        provider: 'custom' as const,
        updateProvider: SignedUpdateProvider,
        config
      };
      updater.setFeedURL(provider);
      reason = null;
    } catch {
      reason = 'update_channel_not_configured';
      updater = null;
    }
  }
  return new DesktopUpdateController(
    options.currentVersion,
    updater,
    options.changed,
    options.prepareInstall,
    options.recoverInstall,
    reason,
    !updater &&
      !options.appleStore &&
      options.packaged &&
      !options.acceptance &&
      ['darwin', 'win32'].includes(process.platform)
      ? manualUpdatePort(process.platform, process.arch, options.openDownload)
      : null
  );
}
