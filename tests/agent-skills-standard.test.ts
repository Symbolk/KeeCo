import { describe, expect, it } from 'vitest';
import { parseAgentSkill } from '@keeco/imports';
const bytes = (text: string) => new TextEncoder().encode(text);
const skill = (fields: string, body = 'body') =>
  bytes(`---\nname: fixture\ndescription: Use fixture\n${fields}\n---\n${body}`);
describe('Agent Skills standard parser', () => {
  it('preserves body, metadata and experimental tool declarations without granting authority', () => {
    const parsed = parseAgentSkill(
      skill(
        'license: MIT\ncompatibility: local tool\nmetadata:\n  version: "autumn"\nallowed-tools: Read Bash(git:*)',
        '\n# Steps\nRead only'
      ),
      'fixture'
    );
    expect(parsed.metadata['metadata']).toEqual({ version: 'autumn' });
    expect(parsed.allowedTools).toBe('Read Bash(git:*)');
    expect(parsed.body).toBe('\n# Steps\nRead only');
    expect(parsed.digest).toMatch(/^sha256:/);
  });
  it.each([
    'name: Other',
    'description: ""',
    'description: 3',
    'compatibility: ""',
    'metadata:\n  version: 1',
    'allowed-tools: [Read]'
  ])('rejects invalid/duplicate field %s', (fields) => {
    expect(() => parseAgentSkill(skill(fields), 'fixture')).toThrow();
  });
  it('requires directory matching and proper YAML boundaries', () => {
    expect(() => parseAgentSkill(skill(''), 'other')).toThrow();
    expect(() => parseAgentSkill(bytes('# no frontmatter'), 'fixture')).toThrow();
    expect(() => parseAgentSkill(new Uint8Array([255]), 'fixture')).toThrow();
  });
  it('rejects invalid lengths, repeated hyphens and uppercase names', () => {
    for (const name of ['Bad', 'bad--name', '-name', 'a'.repeat(65)])
      expect(() =>
        parseAgentSkill(bytes(`---\nname: ${name}\ndescription: valid\n---\n`), name)
      ).toThrow();
    expect(() =>
      parseAgentSkill(
        bytes(`---\nname: fixture\ndescription: ${'a'.repeat(1025)}\n---\n`),
        'fixture'
      )
    ).toThrow();
  });
  it('accepts empty instruction body and additional metadata without executable semantics', () => {
    const parsed = parseAgentSkill(skill('custom-key: preserved', ''), 'fixture');
    expect(parsed.body).toBe('');
    expect(parsed.metadata['custom-key']).toBe('preserved');
  });
});
