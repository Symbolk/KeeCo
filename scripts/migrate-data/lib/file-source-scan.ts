// Scans the legacy source for file-storage surfaces. Only source code and
// compose volume stanzas are read — never real config files, secrets or live
// volume contents. Office / code-workspace volumes are recorded from their
// compose declarations and plugin source only; the brief forbids walking
// actual data volumes.

import { readFileSync } from 'node:fs';
import type { ScannedFile } from './fs-scan';
import type { FileSourceForm } from './types';

export interface FileSourceCandidate {
  readonly id: string;
  readonly relativePath: string;
  readonly digest: string;
  readonly line: number;
  readonly symbol: string;
  readonly form: FileSourceForm;
  readonly rootHint?: string | undefined;
  readonly userBytes: boolean;
  readonly notes: readonly string[];
}

/** Source files that root a filesystem store, from the M01a brief. */
const STORE_SITES: readonly {
  path: string;
  symbol: RegExp;
  rootHint?: string;
  userBytes: boolean;
}[] = [
  {
    path: 'backend/internal/modules/orchestration/integration/attachmentfs/store.go',
    symbol: /func NewStore\(root string\)/,
    rootHint: 'Runtime.AgentAttachmentRoot (default /var/lib/tlaic/runtime/agent-attachments)',
    userBytes: true
  },
  {
    path: 'backend/internal/bootstrap/apiprocess/plugin_bundle_storage.go',
    symbol: /func registerPluginBundleStorage/,
    rootHint:
      'plugins.artifacts.root (signed bundles under <root>/artifacts, code under <root>/code)',
    userBytes: true
  },
  {
    path: 'backend/internal/modules/pluginruntime/integration/distribution/store.go',
    symbol: /func\s+New[A-Za-z]*Store\(|type\s+\w*Store\s+struct/,
    rootHint: 'plugin distribution store',
    userBytes: true
  },
  {
    path: 'backend/internal/modules/pluginruntime/integration/codestore/filesystem/store.go',
    symbol: /func New\(rootPath string\)/,
    rootHint: 'os.Root-based filesystem code store',
    userBytes: true
  },
  {
    path: 'backend/internal/modules/pluginhost/integration/httpauthority/handler.go',
    symbol: /StateDirectory/,
    rootHint: 'plugin-host HTTP authority state directory (execution/cancellation records)',
    userBytes: false
  },
  {
    path: 'backend/internal/platform/config/config.go',
    symbol: /runtimeDataRoot := "\/var\/lib\/tlaic\/runtime"/,
    rootHint: 'Runtime.DataRoot default /var/lib/tlaic/runtime',
    userBytes: true
  }
];

export function scanFileStoreSites(files: readonly ScannedFile[]): FileSourceCandidate[] {
  const results: FileSourceCandidate[] = [];
  for (const site of STORE_SITES) {
    const file = files.find((candidate) => candidate.relativePath === site.path);
    if (!file) continue;
    const lines = readFileSync(file.absolutePath, 'utf8').split('\n');
    lines.forEach((line, index) => {
      if (!site.symbol.test(line)) return;
      results.push({
        id: `file-source:${site.path}#L${index + 1}`,
        relativePath: site.path,
        digest: file.digest,
        line: index + 1,
        symbol: line.trim().slice(0, 120),
        form: 'filesystem-store',
        rootHint: site.rootHint,
        userBytes: site.userBytes,
        notes: ['filesystem storage surface identified in source; volume contents not inspected']
      });
    });
  }
  return results;
}

/**
 * Compose volume declarations. Reads only service volume stanzas of the main
 * compose file — image names and mount paths, no credentials.
 */
export function scanComposeVolumes(
  files: readonly ScannedFile[],
  readTargeted: (relativePath: string) => ScannedFile | null
): FileSourceCandidate[] {
  const results: FileSourceCandidate[] = [];
  const compose = readTargeted('deploy/compose/docker-compose.yml');
  if (compose) {
    const lines = readFileSync(compose.absolutePath, 'utf8').split('\n');
    lines.forEach((line, index) => {
      const match = /^\s*-\s+([A-Za-z0-9_.\\/{}-]+):([A-Za-z0-9_.\\/{}-]+)\s*$/.exec(line);
      if (!match) return;
      const source = match[1] ?? '';
      const target = match[2] ?? '';
      if (!target.startsWith('/var/lib/tlaic') && !target.startsWith('/etc/tlaic')) return;
      results.push({
        id: `file-source:deploy/compose/docker-compose.yml#L${index + 1}`,
        relativePath: compose.relativePath,
        digest: compose.digest,
        line: index + 1,
        symbol: `volume ${source} -> ${target}`,
        form: 'compose-volume',
        rootHint: `${source} mounted at ${target}`,
        userBytes: true,
        notes: ['compose-declared volume; host contents not inspected per M01a boundary']
      });
    });
  }
  // Sandbox scratch path from the shipped example config (placeholders only).
  const exampleConfig = readTargeted('backend/config.example.yaml');
  if (exampleConfig) {
    const lines = readFileSync(exampleConfig.absolutePath, 'utf8').split('\n');
    lines.forEach((line, index) => {
      if (!/^\s*(storage_path|root):\s*\/[A-Za-z0-9_./-]+/.test(line)) return;
      const trimmed = line.trim();
      results.push({
        id: `file-source:backend/config.example.yaml#L${index + 1}`,
        relativePath: exampleConfig.relativePath,
        digest: exampleConfig.digest,
        line: index + 1,
        symbol: trimmed,
        form: 'config-root-default',
        rootHint: trimmed.replace(/:\s*/, ': '),
        userBytes: false,
        notes: ['path key from the shipped example config; real config files are never read']
      });
    });
  }
  void files;
  return results;
}
