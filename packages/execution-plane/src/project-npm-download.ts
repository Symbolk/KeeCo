import { SafeWebTransport } from '@keeco/websearch';
import { createHash } from 'node:crypto';
import {
  createNpmDependencySnapshot,
  inspectNpmDependencies,
  npmDependencyLimits,
  npmIntegrity,
  type NpmDependencyArchive,
  type NpmDependencyPlan
} from './project-npm-dependencies.js';

/** Exact public tarball targets only; no redirects, credential URLs or ambient proxies. */
export function publicNpmArchiveUrl(value: string): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error('npm_dependency_registry_unsupported');
  }
  if (
    url.href !== value ||
    url.origin !== 'https://registry.npmjs.org' ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    !/^\/(?:@[a-z0-9._-]+\/)?[a-z0-9._-]+\/-\/[A-Za-z0-9._+-]+\.tgz$/.test(url.pathname)
  )
    throw new Error('npm_dependency_registry_unsupported');
  return url.href;
}

/** A trusted adapter seam for isolated tests; request data cannot supply a transport. */
export function createNpmDependencyRuntime(
  transport: Pick<SafeWebTransport, 'request' | 'close'> = new SafeWebTransport({
    proxyMode: 'direct'
  }),
  native = false
) {
  return {
    inspect: (input: Parameters<typeof inspectNpmDependencies>[0]) => {
      const plan = inspectNpmDependencies(input, native);
      for (const entry of plan.packages) publicNpmArchiveUrl(entry.url);
      return plan;
    },
    bind: (input: Parameters<typeof createNpmDependencySnapshot>[0]) =>
      createNpmDependencySnapshot(input, native),
    close: () => transport.close(),
    async download(input: {
      tenantId: string;
      plan: NpmDependencyPlan;
      signal: AbortSignal;
      validate(): Promise<void>;
    }): Promise<readonly NpmDependencyArchive[]> {
      // Reject the entire plan before the first request, including unsupported later packages.
      const targets = input.plan.packages.map((entry) => ({
        ...entry,
        url: publicNpmArchiveUrl(entry.url)
      }));
      const archives: NpmDependencyArchive[] = [];
      let total = 0;
      for (const target of targets) {
        input.signal.throwIfAborted();
        await input.validate();
        const response = await transport.request({
          tenantId: input.tenantId,
          url: target.url,
          authorizeUrl: publicNpmArchiveUrl,
          signal: AbortSignal.any([input.signal, AbortSignal.timeout(60_000)]),
          purpose: 'fetch',
          redirects: false,
          allowTruncation: false,
          limit: Math.min(npmDependencyLimits.archiveBytes, npmDependencyLimits.totalBytes - total),
          policy: async () => {
            await input.validate();
            return { internetBlacklist: [], internalWhitelist: [] };
          }
        });
        await response.revalidate();
        input.signal.throwIfAborted();
        if (response.statusCode !== 200 || response.truncated || response.finalUrl !== target.url)
          throw new Error('npm_dependency_download_failed');
        total += response.body.length;
        if (!response.body.length || total > npmDependencyLimits.totalBytes)
          throw new Error('npm_dependency_limit_exceeded');
        const integrity = npmIntegrity(target.integrity);
        if (
          createHash(integrity.algorithm).update(response.body).digest('base64') !==
          integrity.digest
        )
          throw new Error('npm_dependency_integrity_mismatch');
        archives.push({ integrity: target.integrity, bytes: response.body });
      }
      return archives;
    }
  };
}
