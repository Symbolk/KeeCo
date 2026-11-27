import { expect, it } from 'vitest';
import { startupSummary } from '../host/managed-engine.js';

it('keeps the last line of a startup failure, bounded and without credentials', () => {
  const traceback = [
    'Traceback (most recent call last):',
    '  File "serve.py", line 17, in <module>',
    '    from linkeemem.server import build_app',
    "ModuleNotFoundError: No module named 'linkeemem'"
  ].join('\n');
  expect(startupSummary(traceback)).toBe("ModuleNotFoundError: No module named 'linkeemem'");
  // Later output wins over earlier one; blank and colored lines are skipped.
  expect(startupSummary('first\n', '\n\u001b[31mred line\u001b[0m\n   \n')).toBe('red line');
  expect(startupSummary('', '   \n ')).toBeUndefined();
  // A URL with credentials or a bearer token never leaves the host as it was.
  expect(startupSummary('failed: https://user:secret@pypi.example/simple')).toBe(
    'failed: https://<redacted>@pypi.example/simple'
  );
  expect(startupSummary('rejected: Bearer abc.def-123')).toBe('rejected: Bearer <redacted>');
  expect(startupSummary('x'.repeat(500))).toHaveLength(200);
});
