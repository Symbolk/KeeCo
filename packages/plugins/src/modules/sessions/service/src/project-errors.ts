/**
 * Neutral error vocabulary of the projects owner (portability slice, phase
 * 5b 2026-10-23).
 *
 * `ProjectError` previously lived in `projects-pg.ts`, which drags `pg` and
 * `node:crypto` into any SQLite-only closure. The class moved here unchanged
 * (same name, same codes, same messages); `projects-pg.ts` re-exports it so
 * every existing import path keeps the SAME class object.
 */

export class ProjectError extends Error {
  constructor(
    readonly code:
      | 'project_denied'
      | 'project_conflict'
      | 'project_busy'
      | 'project_unavailable'
      | 'project_environment_invalid'
      | 'project_archived'
      | 'project_file_invalid_path'
      | 'project_file_not_found'
      | 'project_file_exists'
      | 'project_file_version_conflict'
      | 'project_file_edit_no_match'
      | 'project_file_edit_ambiguous'
      | 'project_file_too_large'
      | 'project_file_quota',
    message: string
  ) {
    super(message);
  }
}

/** The reviewed precondition failed before Git was asked to mutate the repository. */
export class ProjectGitPreconditionError extends ProjectError {
  constructor(message: string) {
    super('project_conflict', message);
  }
}

/** Version check before staging a local file mutation. A later disk conflict can have effects. */
export class ProjectFilePreconditionError extends ProjectError {
  constructor() {
    super('project_file_version_conflict', '文件已被其他操作修改，请重新读取后再编辑。');
  }
}
