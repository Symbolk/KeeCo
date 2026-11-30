import { mkdtemp, rename, rm, stat } from 'node:fs/promises';

/** Publish complete, immutable directories; concurrent builders keep the first winner. */
export async function ensureImmutableDirectory(
  destination: string,
  build: (staging: string) => Promise<void>
): Promise<void> {
  try {
    await stat(destination);
    return;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  // A sibling guarantees rename stays on the same filesystem.
  const staging = await mkdtemp(`${destination}.building-`);
  try {
    await build(staging);
    try {
      await rename(staging, destination);
    } catch (error) {
      // Another process published its complete, nonempty directory first.
      if (!['EEXIST', 'ENOTEMPTY'].includes((error as NodeJS.ErrnoException).code ?? ''))
        throw error;
    }
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}
