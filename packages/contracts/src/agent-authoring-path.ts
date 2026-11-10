const agentAuthoringPaths = new Set(
  [
    '',
    '/detail',
    '/draft',
    '/draft/update',
    '/draft/editor-document',
    '/draft/editor-document/update',
    '/draft/validation',
    '/revisions',
    '/revisions/detail',
    '/revisions/pin',
    '/candidates',
    '/candidates/build',
    '/candidates/admission',
    '/candidates/admission-decisions',
    '/candidates/admission-decisions/revocations',
    '/releases',
    '/releases/revocations'
  ].map((path) => `/api/v1/agents${path}`)
);
/** Only explicit authoring/publication targets; execution and personal-use are never management selectors. */
export const agentManagementOperation = (path: string): boolean => agentAuthoringPaths.has(path);
