import { sha256Hex } from '@keeco/contracts/sha256';
import type { SkillActivationSnapshot } from '@keeco/contracts';

/** Anonymous legacy strings cannot prove which pinned revision was loaded. */
export function snapshotLoadedSkills(
  pins: readonly { skillId: string; revisionId: string }[],
  documents: readonly (
    string | { revisionId: string; text: string; sourceTrust?: 'hub' | 'external' }
  )[]
): SkillActivationSnapshot[] {
  return pins.flatMap((pin) => {
    const matches = documents.filter(
      (document): document is Exclude<(typeof documents)[number], string> =>
        typeof document !== 'string' && document.revisionId === pin.revisionId
    );
    if (matches.length !== 1 || !matches[0]!.text.trim()) return [];
    const document = matches[0]!;
    return [
      {
        ...pin,
        digest: sha256Hex(document.text),
        characters: document.text.length,
        placement:
          document.sourceTrust === 'hub' || document.sourceTrust === 'external'
            ? 'reference'
            : 'instructions',
        stage: 'registered'
      }
    ];
  });
}
