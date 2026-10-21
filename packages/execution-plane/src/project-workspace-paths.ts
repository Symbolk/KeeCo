/** Defaults for unmanaged generated content. Explicit project files remain
 * authoritative even when their names match one of these entries. */
export const WORKSPACE_IGNORED_ENTRIES: ReadonlySet<string> = new Set([
  'node_modules',
  'dist',
  'build',
  'out',
  'coverage',
  '__pycache__',
  '.venv',
  'venv',
  '.cache',
  '.next',
  '.nuxt',
  'target',
  '.idea',
  '.vscode',
  '.DS_Store'
]);

/** Execution and Git control data never become ordinary synchronized files. */
export function reservedWorkspacePath(relative: string): boolean {
  return relative.split('/').some((name) => name === '.git' || name === '.keeco');
}

export function workspacePathFilter(
  managedPaths: Iterable<string>,
  ignoredName: (name: string) => boolean = (name) => WORKSPACE_IGNORED_ENTRIES.has(name)
): (relative: string) => boolean {
  const managed = new Set<string>();
  for (const path of managedPaths) {
    if (reservedWorkspacePath(path)) continue;
    const parts = path.split('/');
    for (let count = 1; count <= parts.length; count++)
      managed.add(parts.slice(0, count).join('/'));
  }
  return (relative) =>
    reservedWorkspacePath(relative) ||
    (!managed.has(relative) && relative.split('/').some(ignoredName));
}
