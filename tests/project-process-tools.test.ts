import { describe, expect, it } from 'vitest';
import { spawn } from 'node:child_process';
import { projectProcessNativeTools } from '../packages/plugins/src/modules/project-files/tools.js';
import {
  OutputCollector,
  WORKSPACE_IGNORED_ENTRIES,
  buildCommandEnv,
  parseGitStatus,
  projectWorkspaceDirectory,
  validStagePaths,
  validateCommandArgv
} from '@keeco/execution-plane';

describe('project process helpers', () => {
  it('rejects absolute and escaping working directories at the native tool boundary', () => {
    const tool = projectProcessNativeTools(() => null).find(
      (item) => item.id === 'project.process.run'
    )!;
    const command = ['node', '--test', 'ranges.test.mjs'];
    expect(tool.schema.safeParse({ command }).success).toBe(true);
    expect(tool.schema.safeParse({ command, cwd: 'src/测试' }).success).toBe(true);
    for (const cwd of [
      '/workspace',
      '/workspace/src',
      '.',
      '..',
      '../src',
      'src/../secret',
      'C:\\repo',
      'src//test'
    ])
      expect(tool.schema.safeParse({ command, cwd }).success, cwd).toBe(false);
  });
  it('preserves every byte at the head/tail boundary and bounds a single large chunk', () => {
    const collector = new OutputCollector(4, 4);
    collector.push(Buffer.from('abcd'));
    collector.push(Buffer.from('ef'));
    expect(collector.finish()).toEqual({ text: 'abcdef', totalBytes: 6, truncated: false });
    const huge = new OutputCollector(4, 4);
    huge.push(Buffer.from('abcdefghijkl'));
    expect(huge.finish()).toEqual({
      text: 'abcd\n…[输出超出上限，已截断中间 4 字节]…\nijkl',
      totalBytes: 12,
      truncated: true
    });
    const splitUnicode = new OutputCollector(2, 4);
    splitUnicode.push(Buffer.from('中文'));
    expect(splitUnicode.finish().text).toBe('中文');
    const truncatedUnicode = new OutputCollector(4, 4);
    truncatedUnicode.push(Buffer.from('中中中中中'));
    const cutUnicode = truncatedUnicode.finish();
    expect(cutUnicode.truncated).toBe(true);
    expect(cutUnicode.text).toBe('中\n…[输出超出上限，已截断中间 9 字节]…\n中');
    expect(cutUnicode.text).not.toContain('\uFFFD');
  });
  it('keeps real multibyte child output intact at the truncation boundary', async () => {
    const collector = new OutputCollector(4801, 1201);
    const segment = await new Promise<{ text: string; truncated: boolean }>((resolve, reject) => {
      const child = spawn(process.execPath, ['-e', "process.stdout.write('中'.repeat(3000))"], {
        stdio: ['ignore', 'pipe', 'pipe']
      });
      child.stdout.on('data', (chunk: Buffer) => collector.push(chunk));
      child.stderr.resume();
      child.on('error', reject);
      child.on('close', () => resolve(collector.finish()));
    });
    expect(segment.truncated).toBe(true);
    expect(segment.text).not.toContain('\uFFFD');
    expect(segment.text.startsWith('中')).toBe(true);
    expect(segment.text.endsWith('中')).toBe(true);
  });
  it('accepts only argv arrays of bounded non-empty strings', () => {
    expect(validateCommandArgv(['node', 'index.js'])).toEqual({
      ok: true,
      argv: ['node', 'index.js']
    });
    expect(validateCommandArgv([]).ok).toBe(false);
    expect(validateCommandArgv('npm install').ok).toBe(false);
    expect(validateCommandArgv(['']).ok).toBe(false);
    expect(validateCommandArgv(['ok', 'has\0nul']).ok).toBe(false);
    expect(validateCommandArgv(new Array(65).fill('x')).ok).toBe(false);
    expect(validateCommandArgv(['x'.repeat(2_001)]).ok).toBe(false);
  });

  it('whitelists the environment: no other process env leaks in', () => {
    process.env.__KEECO_TEST_SECRET = 'leak-me';
    try {
      const env = buildCommandEnv('/ws/home', '/ws/tmp');
      expect(env.PATH).toBeTruthy();
      expect(env.HOME).toBe('/ws/home');
      expect(env.TMPDIR).toBe('/ws/tmp');
      expect(env.LANG).toBe('C.UTF-8');
      expect(env.KEECO_WORKSPACE).toBe('1');
      expect(env.GIT_CONFIG_VALUE_0).toBe('/workspace');
      expect(Object.keys(env)).not.toContain('__KEECO_TEST_SECRET');
    } finally {
      delete process.env.__KEECO_TEST_SECRET;
    }
  });

  it('captures head and tail honestly with truncation counts', () => {
    const small = new OutputCollector(64, 16);
    small.push(Buffer.from('hello '));
    small.push(Buffer.from('world'));
    const whole = small.finish();
    expect(whole).toMatchObject({ text: 'hello world', totalBytes: 11, truncated: false });

    const bounded = new OutputCollector(8, 4);
    for (const chunk of ['aaaa', 'bbbb', 'cccc', 'dddd', 'eeee']) bounded.push(Buffer.from(chunk));
    const cut = bounded.finish();
    expect(cut.truncated).toBe(true);
    expect(cut.totalBytes).toBe(20);
    expect(cut.text.startsWith('aaaabbbb')).toBe(true);
    expect(cut.text.endsWith('eeee')).toBe(true);
    expect(cut.text).toContain('截断');
  });

  it('parses porcelain status into bounded facts', () => {
    const parsed = parseGitStatus('## main...origin/main\n M src/a.ts\n?? b.ts\n');
    expect(parsed.branch).toBe('main');
    expect(parsed.dirtyFiles).toBe(2);
    expect(parsed.entries).toEqual([' M src/a.ts', '?? b.ts']);
    expect(parseGitStatus('## HEAD (no branch)\n').branch).toBeNull();
    expect(parseGitStatus('').dirtyFiles).toBe(0);
  });

  it('resolves workspace directories from id segments and rejects escapes', () => {
    const resolved = projectWorkspaceDirectory(
      '/ws',
      '018fabc1-0000-7000-8000-000000000000',
      '018fabc2-0000-7000-8000-000000000001'
    );
    expect(resolved.startsWith('/ws' + '/')).toBe(true);
    expect(() => projectWorkspaceDirectory('/ws', '../escape', 'x')).toThrow(
      /project_workspace_invalid_segment/
    );
  });

  it('accepts only explicit bounded stage paths', () => {
    expect(validStagePaths(['src', 'src/app.ts'])).toEqual(['src', 'src/app.ts']);
    expect(validStagePaths([])).toBeNull();
    expect(validStagePaths(['.'])).toBeNull();
    expect(validStagePaths(['..'])).toBeNull();
    expect(validStagePaths(['ok', 'bad\\path'])).toBeNull();
    expect(validStagePaths(new Array(101).fill('src'))).toBeNull();
  });

  it('keeps build artifacts out of sync-back', () => {
    expect(WORKSPACE_IGNORED_ENTRIES.has('node_modules')).toBe(true);
    expect(WORKSPACE_IGNORED_ENTRIES.has('dist')).toBe(true);
    expect(WORKSPACE_IGNORED_ENTRIES.has('src')).toBe(false);
  });
});
