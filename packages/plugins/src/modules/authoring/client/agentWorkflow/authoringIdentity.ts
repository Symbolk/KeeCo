const AUTHORING_KEY_PATTERN = /^[a-z0-9][a-z0-9_-]{0,127}$/;

export function buildAgentKey(name: string) {
  return buildAuthoringKey(name, 'agent');
}

export function buildWorkflowKey(name: string) {
  return buildAuthoringKey(name, 'workflow');
}

export function validAuthoringKey(value: string) {
  return AUTHORING_KEY_PATTERN.test(value);
}

function buildAuthoringKey(name: string, prefix: 'agent' | 'workflow') {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/g, '');
  const suffix = Math.random().toString(36).slice(2, 8) || Date.now().toString(36);
  return slug ? `${slug}-${suffix}` : `${prefix}-${suffix}`;
}
