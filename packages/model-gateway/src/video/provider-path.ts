const VERSION_SEGMENT = /\/v\d+(?:[a-z]+\d*)?$/i;

/** Keep an explicit provider version, including alpha and numbered previews. */
export function versionedVideoPath(pathname: string, path: string): string {
  const trimmed = pathname.replace(/\/$/, '');
  return trimmed + (VERSION_SEGMENT.test(trimmed) ? '' : '/v1') + path;
}
