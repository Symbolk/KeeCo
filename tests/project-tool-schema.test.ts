import { Ajv } from 'ajv';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { newEntityId } from '@keeco/ids';
import { shellRunSchema } from '../packages/plugins/src/modules/project-files/shell-tools.js';
import { projectFileReadSchema } from '../packages/plugins/src/modules/project-files/tools.js';

// Use the exported contract, not just the runtime parser: refinements alone
// disappear from the definitions used by the model and pre-dispatch validation.
function exportedValidator(schema: z.ZodObject) {
  const { $schema: _dialect, ...input } = z.toJSONSchema(schema, { io: 'input' });
  return new Ajv({ strict: false, validateFormats: false }).compile(input);
}

describe('project tool parameter contracts', () => {
  const projectId = newEntityId(),
    fileRootId = newEntityId();
  const shell = { folderRevision: 1, script: 'printf done' };
  const validateShell = exportedValidator(shellRunSchema);
  it.each([
    ['project', { ...shell, projectId }, true],
    ['session folder', { ...shell, fileRootId }, true],
    ['neither root', shell, false],
    ['both roots', { ...shell, projectId, fileRootId }, false],
    ['null root', { ...shell, projectId: null }, false],
    ['missing revision', { projectId, script: shell.script }, false],
    ['blank script', { ...shell, projectId, script: ' \n\t' }, false],
    ['NUL in script', { ...shell, projectId, script: 'echo\0test' }, false],
    ['multiline script', { ...shell, projectId, script: '\nprintf done\n' }, true],
    ['unknown argument', { ...shell, projectId, tenantId: 'forged' }, false]
  ])('keeps shell %s identical in JSON Schema and runtime validation', (_name, input, valid) => {
    expect(shellRunSchema.safeParse(input).success).toBe(valid);
    expect(validateShell(input)).toBe(valid);
  });

  const validateRead = exportedValidator(projectFileReadSchema);
  it.each([
    [{ path: 'README.md' }, true],
    [{ path: 'README.md', offset: 0 }, true],
    [{ path: 'README.md', lines: { start: 1, count: 20 } }, true],
    [{ path: 'README.md', offset: 0, lines: { start: 1, count: 20 } }, false]
  ])('keeps file read pagination identical for %j', (input, valid) => {
    expect(projectFileReadSchema.safeParse(input).success).toBe(valid);
    expect(validateRead(input)).toBe(valid);
  });
});
