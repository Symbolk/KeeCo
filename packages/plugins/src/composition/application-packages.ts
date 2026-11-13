import type { AppPackageUpload } from '@keeco/contracts';
import { bundledApplicationPackages } from './application-packages.generated.js';

/** Exact app.yaml package bytes, parsed by the same intake used for contributions. */
export function builtInApplicationPackages(): AppPackageUpload[] {
  return bundledApplicationPackages.map((entry) => ({
    files: entry.files.map((file) => ({ ...file }))
  }));
}
