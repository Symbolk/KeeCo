import { describe, expect, it } from 'vitest';
import { InMemorySkillStore, SkillService } from '@keeco/skills';
import {
  ensureExtendedSkillLibrary,
  extendedLibraryDefinitions
} from '../apps/api/src/skill-library-content.js';

describe('extended skill library', () => {
  it('ships well-formed, unique, instruction-only definitions', () => {
    const seen = new Set<string>();
    for (const definition of extendedLibraryDefinitions()) {
      expect(seen.has(definition.key), `duplicate key ${definition.key}`).toBe(false);
      seen.add(definition.key);
      expect(definition.instruction.startsWith('# ')).toBe(true);
      expect(definition.description.length).toBeGreaterThan(10);
      expect(definition.name.length).toBeGreaterThan(2);
      // The manifest's own entry cap (64 KiB) and secret heuristic must hold
      // for every shipped document.
      expect(new TextEncoder().encode(definition.instruction).byteLength).toBeLessThan(64 * 1024);
      expect(definition.instruction.toLowerCase()).not.toContain('api_key=');
    }
    expect(seen.size).toBeGreaterThanOrEqual(10);
  });

  it('imports every definition as a ready revision and replays idempotently', async () => {
    const service = new SkillService(new InMemorySkillStore());
    const records = await ensureExtendedSkillLibrary(service, 'lib-test');
    expect(records).toHaveLength(extendedLibraryDefinitions().length);
    for (const record of records) {
      expect(record.status).toBe('active');
      expect(record.latestRevisionStatus).toBe('ready');
      expect(record.latestRevisionRevoked).toBe(false);
      expect(record.key).toMatch(/^library\./);
    }
    const replay = await ensureExtendedSkillLibrary(service, 'lib-test');
    expect(replay.map((record) => record.latestRevisionId)).toEqual(
      records.map((record) => record.latestRevisionId)
    );
  });
});
