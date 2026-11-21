import { it } from 'vitest';
import { scanEnginePins } from '../../packages/imports/src/scanning/external-scan-policy.js';

export const externalScannerPlatform = scanEnginePins() !== undefined;
const requested = process.env.KEECO_TEST_EXTERNAL_SCANNER === '1';
if (requested && !externalScannerPlatform)
  throw new Error('Real external scanner tests require a supported scanner platform.');

// The Linux CI scanner job installs the native engines for these tests.
export const externalScannerEnabled =
  externalScannerPlatform && (process.platform === 'darwin' || requested);
export const itWithExternalScanner: ReturnType<typeof it.runIf> = it.runIf(externalScannerEnabled);
