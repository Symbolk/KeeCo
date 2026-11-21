import { posix } from 'node:path';
import type { RawImportFile } from '../local-preview/formats/types.js';
import { contentDigest } from '../formats/util.js';
import { MCP_SCHEMA, diagnostic } from '../local-preview/standard/types.js';
import type { StandardDiagnostic, StandardPluginPackage } from '../local-preview/standard/types.js';
import { parseAgentPluginPackage } from '../local-preview/standard/package.js';

function stable(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stable);
  if (value !== null && typeof value === 'object')
    return Object.fromEntries(
      Object.entries(value)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([key, item]) => [key, stable(item)])
    );
  return value;
}
function json(value: unknown): Uint8Array {
  return new TextEncoder().encode(`${JSON.stringify(stable(value), null, 2)}\n`);
}

/** Returns portable file bytes; never writes a destination or executes assets. */
export function exportAgentPluginPackage(pkg: StandardPluginPackage): {
  files: RawImportFile[];
  directories: string[];
  differences: StandardDiagnostic[];
} {
  const differences: StandardDiagnostic[] = [];
  const files: RawImportFile[] = [];
  const acceptedSkills = new Set(
    pkg.skills.map((skill) => skill.path.split('/').slice(0, 2).join('/'))
  );
  for (const file of pkg.files) {
    if (file.path === 'plugin.json' || file.path === 'mcp.json') continue;
    if (file.path === 'skills' || file.path.startsWith('mcp.json/')) {
      differences.push(
        diagnostic(
          'component',
          'export_omitted_invalid_location',
          file.path,
          'Invalid fixed component location omitted'
        )
      );
      continue;
    }
    const skillRoot = file.path.split('/').slice(0, 2).join('/');
    if (file.path.startsWith('skills/') && !acceptedSkills.has(skillRoot)) {
      differences.push(
        diagnostic(
          'component',
          'export_omitted_invalid_skill',
          file.path,
          'File belongs to an unavailable or undiscovered skill'
        )
      );
      continue;
    }
    files.push({ path: file.path, content: Uint8Array.from(file.content) });
  }
  files.push({ path: 'plugin.json', content: json(pkg.manifest) });
  if (pkg.files.some((file) => file.path === 'mcp.json') || pkg.servers.length)
    files.push({
      path: 'mcp.json',
      content: json({
        $schema: MCP_SCHEMA,
        mcpServers: Object.fromEntries(
          pkg.servers.map((server) => {
            const config = structuredClone(server.config);
            if (config.type === 'stdio') {
              for (const item of server.paths) {
                if (posix.normalize(item.declaredPath).replace(/\/+$/, '') !== item.path) {
                  if (item.kind === 'file') config.command = './' + item.path;
                  else config.cwd = './' + item.path;
                  differences.push(
                    diagnostic(
                      'format',
                      'export_resolved_symlink_path',
                      'mcp.json/' + server.name,
                      'Resolved package path replaces symlink-dependent spelling for a portable copy'
                    )
                  );
                }
              }
            }
            return [server.name, config];
          })
        )
      })
    });
  for (const file of files.filter((file) => ['plugin.json', 'mcp.json'].includes(file.path))) {
    const original = pkg.files.find((item) => item.path === file.path);
    if (!original || contentDigest(original.content) !== contentDigest(file.content))
      differences.push(
        diagnostic(
          'format',
          'export_canonicalized',
          file.path,
          'Portable configuration canonicalized; original raw digest remains on the import record'
        )
      );
  }
  differences.push(
    ...pkg.diagnostics.filter((item) => item.layer === 'component' || item.layer === 'admission')
  );
  files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const directories = pkg.directories.filter(
    (path) =>
      path !== 'mcp.json' &&
      !path.startsWith('mcp.json/') &&
      (!path.startsWith('skills/') || acceptedSkills.has(path.split('/').slice(0, 2).join('/')))
  );
  const check = parseAgentPluginPackage({ market: 'agent-plugins', files, directories });
  if (
    !check.ok ||
    check.pkg.skills.length !== pkg.skills.length ||
    check.pkg.servers.length !== pkg.servers.length
  )
    throw new Error('Portable export failed reparse validation');
  return { files, directories, differences };
}
