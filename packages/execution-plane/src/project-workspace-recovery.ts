import { createHash } from 'node:crypto';
import { lstat, readFile, readlink, readdir, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  projectFilePathSchema,
  type ProjectRecoveryEntry,
  type ProjectRecoveryReview
} from '@keeco/contracts';
import { ProjectError } from '@keeco/plugins/builtin/sessions';

/** Runtime inventory for one project, outside the command-writable workspace.
 * Paths identify filesystem nodes; this does not allocate application entities. */
type Pending = { path: string; reason: string }[];
type Observed = ProjectRecoveryEntry & { stamp: unknown[] };
const hash = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');
const contains = (parent: string, child: string) =>
  parent === child || child.startsWith(`${parent}/`);

export class ProjectWorkspaceRecovery {
  private readonly journal: string;
  constructor(
    private readonly directory: string,
    private readonly safe: (target: string) => Promise<void>
  ) {
    this.journal = `${directory}.recovery.json`;
  }
  private async pending(): Promise<Pending> {
    try {
      if ((await lstat(this.journal)).size > 2_097_152)
        throw new Error('project_recovery_inventory_too_large');
      const value = JSON.parse(await readFile(this.journal, 'utf8')) as Pending;
      if (
        !Array.isArray(value) ||
        value.length > 5000 ||
        value.some(
          (entry) =>
            !projectFilePathSchema.safeParse(entry.path).success || typeof entry.reason !== 'string'
        )
      )
        throw new Error('project_recovery_inventory_invalid');
      return value;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw error;
    }
  }
  private async publish(entries: Pending) {
    const temporary = `${this.journal}.tmp`;
    await writeFile(temporary, JSON.stringify(entries), { mode: 0o600 });
    await rename(temporary, this.journal);
  }
  async capture(entries: Pending) {
    entries = await Promise.all(
      entries
        .filter((entry) => projectFilePathSchema.safeParse(entry.path).success)
        .map(async (entry) => {
          const parts = entry.path.split('/');
          for (let index = 1; index < parts.length; index++) {
            const parent = parts.slice(0, index).join('/');
            try {
              const info = await lstat(path.join(this.directory, parent));
              if (!info.isDirectory() || info.isSymbolicLink()) return { ...entry, path: parent };
            } catch (error) {
              if ((error as NodeJS.ErrnoException).code === 'ENOENT') break;
              throw error;
            }
          }
          return entry;
        })
    );
    const previous = await this.pending();
    const unique = new Map(
      [...previous, ...entries]
        .filter((entry) => projectFilePathSchema.safeParse(entry.path).success)
        .map((entry) => [entry.path, entry])
    );
    const sorted = [...unique.values()].sort((a, b) => a.path.length - b.path.length);
    const roots: Pending = [];
    for (const entry of sorted)
      if (!roots.some((parent) => contains(parent.path, entry.path))) roots.push(entry);
    if (roots.length) await this.publish(roots);
  }
  async hasPending() {
    return (await this.pending()).length > 0;
  }
  async requireResolved() {
    if ((await this.pending()).length)
      throw new ProjectError(
        'project_conflict',
        '有未处理的执行结果，请在项目文件标签页的“同步冲突”中核对后继续。'
      );
  }
  async review(): Promise<ProjectRecoveryReview> {
    const pending = await this.pending();
    const observed: Observed[] = [];
    let truncated = false,
      totalBytes = 0;
    const visit = async (relative: string, reason: string) => {
      if (observed.length >= 5000) {
        truncated = true;
        return;
      }
      const target = path.join(this.directory, relative);
      // A final symlink is displayed as unsupported and may be explicitly
      // discarded. Its target is never read; ancestors must remain real dirs.
      await this.safe(path.dirname(target));
      let info;
      try {
        info = await lstat(target);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
        observed.push({ path: relative, reason, kind: 'missing', size: 0, stamp: [] });
        return;
      }
      const entry: Observed = {
        path: relative,
        reason,
        kind: info.isDirectory()
          ? 'directory'
          : info.isFile() && info.nlink === 1
            ? 'file'
            : 'unsupported',
        size: info.size,
        stamp: [info.dev, info.ino, info.mode, info.size, info.mtimeMs, info.ctimeMs]
      };
      observed.push(entry);
      if (info.isSymbolicLink()) entry.stamp.push(await readlink(target));
      if (entry.kind === 'file' && info.size <= 1_048_576 && totalBytes + info.size <= 33_554_432) {
        const bytes = await readFile(target);
        totalBytes += bytes.length;
        entry.stamp.push(hash(bytes));
      }
      if (info.isDirectory()) {
        const names = (await readdir(target)).sort();
        for (const name of names) {
          if (observed.length >= 5000) {
            truncated = true;
            break;
          }
          await visit(`${relative}/${name}`, reason);
        }
      }
    };
    for (const entry of pending) await visit(entry.path, entry.reason);
    return {
      available: true,
      revision: hash(JSON.stringify([pending, observed, truncated])),
      truncated,
      entries: observed.map(({ stamp: _stamp, ...entry }) => entry)
    };
  }
  async selected(relative: string, revision?: string) {
    const review = await this.review();
    if (revision !== undefined && review.revision !== revision)
      throw new ProjectError(
        'project_file_version_conflict',
        '未同步结果已变化，请刷新后重新核对。'
      );
    const entry = review.entries.find((item) => item.path === relative);
    if (!entry) throw new ProjectError('project_file_not_found', '未同步结果不存在。');
    return { review, entry };
  }
  async bytes(relative: string, limit = 1_048_576) {
    const { entry } = await this.selected(relative);
    if (entry.kind !== 'file')
      throw new ProjectError('project_file_invalid_path', '请选择执行结果中的文件。');
    if (entry.size > limit)
      throw new ProjectError('project_file_too_large', '执行结果超过项目单文件上限，未写入项目。');
    const target = path.join(this.directory, relative);
    await this.safe(target);
    const bytes = await readFile(target);
    if (bytes.length > limit)
      throw new ProjectError('project_file_too_large', '文件超过项目单文件上限。');
    return bytes;
  }
  async discard(relative: string, revision: string) {
    const { review, entry } = await this.selected(relative, revision);
    if (review.truncated && entry.kind === 'directory')
      throw new ProjectError('project_conflict', '目录内容未完整读取，请先逐项处理文件。');
    const target = path.join(this.directory, relative);
    await this.safe(path.dirname(target));
    await rm(target, { recursive: entry.kind === 'directory', force: true });
    // A crash after removal leaves a visible missing item, rather than hiding
    // an unfinished decision. Repeating an explicit discard remains safe.
    await this.publish((await this.pending()).filter((item) => !contains(relative, item.path)));
  }
}
