/**
 * Driver installation verification (§8 trusted-resource discipline) — the
 * composition-root gate for the whole computer family. The cua-driver is an
 * operator-supplied native binary, so "the config names a path" proves
 * nothing: composition requires (1) a regular file, (2) executable by this
 * process, (3) readable, (4) whose sha256 matches the config's driverSha256
 * pin exactly. Any miss keeps the family absent — no target, no session
 * face, no plugin — never a sealed-but-dead tool face or an unverified
 * binary running as this process's child.
 *
 * The pin is the ON-DISK binary digest (scripts/interaction/
 * driver-manifest.json records the full provenance chain: upstream release
 * tarball digest → extracted binary digest). Hashing is streamed (~73MB for
 * 0.34.1); it runs once per boot, before any surface can seal computer.*.
 */

import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import {
  access as accessAsync,
  constants as fsConstants,
  stat as statAsync
} from 'node:fs/promises';

export type DriverVerificationReason =
  'not_a_regular_file' | 'not_executable' | 'unreadable' | 'digest_mismatch';

export interface DriverVerification {
  readonly ok: boolean;
  /** Present exactly when ok is false. */
  readonly reason?: DriverVerificationReason;
  /** The digest actually computed (lowercase hex); present once hashed. */
  readonly actualSha256?: string;
  /** Human-readable detail for the boot log; present exactly when ok is false. */
  readonly detail?: string;
}

async function sha256OfFile(path: string): Promise<string> {
  const hash = createHash('sha256');
  await new Promise<void>((resolve, reject) => {
    const stream = createReadStream(path);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('error', reject);
    stream.on('end', () => resolve());
  });
  return hash.digest('hex');
}

/**
 * Verify the pinned driver installation. Never throws — every failure mode
 * (missing path, permission error, hash I/O error) is a {ok:false} verdict
 * so callers keep booting and report the honest absence.
 */
export async function verifyDriverInstallation(input: {
  readonly binaryPath: string;
  /** Config driverSha256 pin, 64 lowercase hex (schema-guaranteed upstream). */
  readonly expectedSha256: string;
}): Promise<DriverVerification> {
  try {
    const stats = await statAsync(input.binaryPath);
    if (!stats.isFile()) {
      return {
        ok: false,
        reason: 'not_a_regular_file',
        detail: `driver binary path is not a regular file: ${input.binaryPath}`
      };
    }
    await accessAsync(input.binaryPath, fsConstants.X_OK);
  } catch (error) {
    const detail = `driver binary not usable at ${input.binaryPath}: ${
      error instanceof Error ? error.message : String(error)
    }`;
    return {
      ok: false,
      reason:
        typeof (error as NodeJS.ErrnoException).code === 'string' &&
        (error as NodeJS.ErrnoException).code === 'EACCES'
          ? 'not_executable'
          : 'not_a_regular_file',
      detail
    };
  }
  let actual: string;
  try {
    actual = await sha256OfFile(input.binaryPath);
  } catch (error) {
    return {
      ok: false,
      reason: 'unreadable',
      detail: `driver binary unreadable at ${input.binaryPath}: ${
        error instanceof Error ? error.message : String(error)
      }`
    };
  }
  if (actual !== input.expectedSha256.toLowerCase()) {
    return {
      ok: false,
      reason: 'digest_mismatch',
      actualSha256: actual,
      detail: `driver binary digest mismatch at ${input.binaryPath}: expected ${input.expectedSha256}, got ${actual} — the installation is not the pinned one; refusing to compose computer-use`
    };
  }
  return { ok: true };
}
