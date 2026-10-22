import semver from 'semver';

/** One canonical SemVer for the host, installers, catalogs and update feeds. */
export function isDesktopVersion(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const parsed = semver.parse(value, { loose: false });
  if (!parsed || [parsed.major, parsed.minor, parsed.patch].some((n) => n > 999)) return false;
  const canonical = parsed.version + (parsed.build.length ? '+' + parsed.build.join('.') : '');
  return canonical === value;
}
