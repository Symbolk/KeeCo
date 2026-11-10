import { describe, expect, it } from 'vitest';
import { parseProjectDiff, parseProjectGitStatus } from '@keeco/contracts';

describe('project Git observations', () => {
  it('preserves literal names, rename source, conflict and two-sided changes', () => {
    const result = parseProjectGitStatus(
      '## main...origin/main [ahead 2]\0R  new -> 名字.ts\0old name.ts\0MM both.ts\0UU conflict.ts\0?? nested/a[1].ts\0'
    );
    expect(result.branch).toBe('main');
    expect(result.incomplete).toBe(false);
    expect(result.changes).toMatchObject([
      { path: 'new -> 名字.ts', originalPath: 'old name.ts', staged: true, unstaged: false },
      { path: 'both.ts', staged: true, unstaged: true },
      { path: 'conflict.ts', conflicted: true },
      { path: 'nested/a[1].ts', untracked: true }
    ]);
  });
  it('does not fabricate complete records when a bounded process output cuts a rename', () => {
    const result = parseProjectGitStatus('## main\0 M ok.ts\0R  dest.ts\0source');
    expect(result.incomplete).toBe(true);
    expect(result.changes).toHaveLength(1);
    expect(parseProjectGitStatus('## No commits yet on main\0').branch).toBe('main');
    expect(parseProjectGitStatus('## HEAD (no branch)\0').branch).toBeNull();
  });
  it('uses hunk ranges for line numbers and preserves header-like source lines', () => {
    const result = parseProjectDiff(
      [
        'diff --git a/a.ts b/a.ts',
        'index 1..2 100644',
        '--- a/a.ts',
        '+++ b/a.ts',
        '@@ -10,2 +10,3 @@ method',
        ' keep',
        '---- old',
        '++++ new',
        '+last',
        '\\ No newline at end of file',
        ''
      ].join('\n')
    );
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({ added: 2, removed: 1, binary: false });
    expect(result[0]!.hunks[0]!.lines).toEqual([
      { kind: 'context', text: 'keep', oldLine: 10, newLine: 10 },
      { kind: 'removed', text: '--- old', oldLine: 11 },
      { kind: 'added', text: '+++ new', newLine: 11 },
      { kind: 'added', text: 'last', newLine: 12 },
      { kind: 'notice', text: 'No newline at end of file' }
    ]);
  });
  it('keeps binary, empty added files, rename-only and combined conflict metadata visible', () => {
    const result = parseProjectDiff(
      'diff --git a/a b/a\nBinary files a/a and b/a differ\n' +
        'diff --git a/b b/b\nnew file mode 100644\n' +
        'diff --git a/c b/d\nsimilarity index 100%\nrename from c\nrename to d\n' +
        'diff --cc e\n@@@ -1,1 -1,1 +1,2 @@@\n++<<<<<<< HEAD\n'
    );
    expect(result).toHaveLength(4);
    expect(result[0]!.binary).toBe(true);
    expect(result[1]!.metadata).toContain('new file mode 100644');
    expect(result[2]!.metadata).toContain('rename to d');
    expect(result[3]!.metadata).toContain('++<<<<<<< HEAD');
  });
});
