import type { FileEntry } from '@keeco/shared/api/types/files';
import { isOlderArtifactVersion } from '../../shared/domain/artifactPayload';

export function catalogFileKey(entry: FileEntry) {
  return entry.kind === 'attachment'
    ? 'artifact:' + (entry.artifactId ?? entry.id)
    : entry.kind + ':' + entry.id;
}

// Session resource authority accepts both the bare artifact ID and its prefixed form.
export function sessionFileKey(resourceId: string) {
  return resourceId.startsWith('document:') || resourceId.startsWith('artifact:')
    ? resourceId
    : 'artifact:' + resourceId;
}

export type MaterialFileListing = {
  id: string;
  source?: string;
  date?: string;
  versionRef?: string;
  access?: 'current' | 'unavailable';
  matchedFavorite?: boolean;
};

export function compareRevisions(a: { versionRef?: string }, b: { versionRef?: string }) {
  if (isOlderArtifactVersion(a.versionRef, b.versionRef)) return 1;
  if (isOlderArtifactVersion(b.versionRef, a.versionRef)) return -1;
  return 0;
}

function preferFile(candidate: MaterialFileListing, current: MaterialFileListing) {
  // The catalog opens the current file. Session deliveries and bookmarks pin a revision.
  if (candidate.access !== current.access)
    return candidate.access === 'current' || current.access === 'unavailable';
  const order = compareRevisions(candidate, current);
  if (order !== 0) return order < 0;
  if (!!candidate.matchedFavorite !== !!current.matchedFavorite) return !candidate.matchedFavorite;
  return (candidate.date ?? '') > (current.date ?? '');
}

export function groupMaterialFiles<T extends MaterialFileListing>(rows: T[]) {
  const files = new Map<string, { item: T; sources: Set<string>; matchedFavorite: boolean }>();
  for (const row of rows) {
    const file = files.get(row.id);
    if (file) {
      if (preferFile(row, file.item)) file.item = row;
      if (row.source) file.sources.add(row.source);
      if (row.matchedFavorite) file.matchedFavorite = true;
    } else {
      files.set(row.id, {
        item: row,
        sources: new Set(row.source ? [row.source] : []),
        matchedFavorite: !!row.matchedFavorite
      });
    }
  }
  return Array.from(files.values(), ({ item, sources, matchedFavorite }) => ({
    ...item,
    source: [...sources].join('、'),
    matchedFavorite
  }));
}
