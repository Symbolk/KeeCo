import { isAbsolute, join } from 'node:path';

export function acceptancePath(name = 'KEECO_ACCEPTANCE_DATA_ROOT', ...parts) {
  const value = process.env[name];
  if (!value || !isAbsolute(value))
    throw new Error(`Set ${name} to an absolute path for this acceptance run`);
  return join(value, ...parts);
}

export function acceptanceOrigin() {
  const url = new URL(process.env.KEECO_ACCEPTANCE_ORIGIN ?? '');
  if (url.protocol !== 'https:' || url.href !== url.origin + '/') {
    throw new Error('KEECO_ACCEPTANCE_ORIGIN must be a trusted HTTPS origin');
  }
  return url.origin;
}
