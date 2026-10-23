import { realpath } from 'node:fs/promises';
import { isAbsolute } from 'node:path';
import type { ProjectView } from '@keeco/contracts';

/** Call separately for each resource actor, and only on the local host. */
export async function groupLocalProjectNavigation(projects: ProjectView[]): Promise<ProjectView[]> {
  const paths = new Map<string, Promise<string>>();
  const groups = new Map<string, ProjectView[]>();
  await Promise.all(
    projects.map(async (project) => {
      const path = project.localFolder?.path ?? project.externalAgent?.projectPath;
      if (!path || !isAbsolute(path)) return;
      // Resolve aliases on this host. If a directory is unavailable, only identical
      // recorded paths can group; do not guess case folding or resolve '..'.
      if (!paths.has(path))
        paths.set(
          path,
          realpath(path).catch(() => path)
        );
      const key = JSON.stringify([project.lifecycle, await paths.get(path)]);
      const group = groups.get(key) ?? [];
      group.push(project);
      groups.set(key, group);
    })
  );
  const ids = new Map<string, string>();
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    // Stable across activity sorting and refreshes, using an existing owner ID.
    group.sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
    for (const project of group) ids.set(project.id, group[0]!.id);
  }
  return projects.map((project) => {
    const navigationGroupId = ids.get(project.id);
    return navigationGroupId ? { ...project, navigationGroupId } : project;
  });
}
