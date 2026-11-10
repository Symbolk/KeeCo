import { it } from 'vitest';

// The production scanner verifies release binaries pinned specifically for Apple silicon.
export const externalScannerPlatform = process.platform === 'darwin' && process.arch === 'arm64';
export const itWithExternalScanner: ReturnType<typeof it.runIf> = it.runIf(externalScannerPlatform);
