import { createHash } from 'node:crypto';
import { lstat, mkdir, readdir, rename, rm, rmdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import type { ProjectFileMoveResult, ProjectFileNodeObservation } from '@keeco/contracts';
import { ProjectError } from '../sessions/index.js';

export interface LocalTreeAccess {
  path: string;
  validate(): Promise<void>;
}
interface Node {
  path: string;
  kind: 'file' | 'directory';
  dev: number;
  ino: number;
  mtime: number;
  digest: string;
}
interface TreePort {
  path(access: LocalTreeAccess, path: string, createParents?: boolean): Promise<string>;
  allowed(path: string): boolean;
  bytes(access: LocalTreeAccess, path: string): Promise<{ bytes: Buffer } | null>;
  moving(nodes: Node[], destination: string): Promise<void>;
  removed(nodes: Node[]): Promise<void>;
}
const contains = (root: string, path: string) => root === path || path.startsWith(`${root}/`);
const conflict = () =>
  new ProjectError('project_file_version_conflict', '文件或文件夹已变化，请刷新后重试。');
const occupied = () => new ProjectError('project_file_exists', '目标位置已存在同名文件或文件夹。');
const notFound = () => new ProjectError('project_file_not_found', '文件或文件夹不存在。');
const absent = (reason: unknown) => (reason as NodeJS.ErrnoException).code === 'ENOENT';

/** Filesystem operations run under the same per-project coordinator as editor writes. */
export class LocalCodeTree {
  constructor(
    private readonly access: LocalTreeAccess,
    private readonly port: TreePort
  ) {}
  private async capture(path: string) {
    const nodes: Node[] = [];
    let bytes = 0;
    const walk = async (path: string): Promise<void> => {
      if (nodes.length >= 10_000)
        throw new ProjectError('project_file_quota', '此文件夹过大，请选择更具体的目录。');
      if (!this.port.allowed(path))
        throw new ProjectError(
          'project_file_invalid_path',
          '文件夹包含受保护的路径，请在系统文件管理器中操作。'
        );
      const absolute = await this.port.path(this.access, path);
      const stat = await lstat(absolute).catch((reason) => {
        if (absent(reason)) throw notFound();
        throw reason;
      });
      if (stat.isSymbolicLink() || (!stat.isDirectory() && (!stat.isFile() || stat.nlink !== 1)))
        throw new ProjectError(
          'project_file_invalid_path',
          '不支持操作符号链接、硬链接或特殊文件。'
        );
      const node: Node = {
        path,
        kind: stat.isDirectory() ? 'directory' : 'file',
        dev: stat.dev,
        ino: stat.ino,
        mtime: stat.mtimeMs,
        digest: ''
      };
      nodes.push(node);
      if (node.kind === 'directory') {
        for (const name of (await readdir(absolute)).sort()) await walk(`${path}/${name}`);
        const after = await lstat(absolute);
        if (after.dev !== stat.dev || after.ino !== stat.ino || after.mtimeMs !== stat.mtimeMs)
          throw conflict();
      } else {
        const content = await this.port.bytes(this.access, path);
        if (!content) throw conflict();
        bytes += content.bytes.length;
        if (bytes > 32 * 1024 * 1024)
          throw new ProjectError('project_file_quota', '此文件夹超过 32 MiB 操作检查上限。');
        node.digest = createHash('sha256').update(content.bytes).digest('hex');
      }
    };
    await walk(path);
    await this.access.validate();
    const observation: ProjectFileNodeObservation = {
      path,
      kind: nodes[0]!.kind,
      revision: createHash('sha256').update(JSON.stringify(nodes)).digest('hex')
    };
    return { nodes, observation };
  }
  async observe(path: string) {
    return (await this.capture(path)).observation;
  }
  private async requireRevision(path: string, expected: string) {
    const captured = await this.capture(path);
    if (captured.observation.revision !== expected) throw conflict();
    return captured;
  }
  private async requireAbsent(path: string) {
    try {
      await lstat(path);
    } catch (reason) {
      if (absent(reason)) return;
      throw reason;
    }
    throw occupied();
  }
  async createDirectory(input: { path: string }) {
    const absolute = await this.port.path(this.access, input.path, true);
    await this.access.validate();
    try {
      await mkdir(absolute);
    } catch (reason) {
      if ((reason as NodeJS.ErrnoException).code === 'EEXIST') throw occupied();
      throw reason;
    }
    return this.observe(input.path);
  }
  async move(input: {
    path: string;
    destination: string;
    expectedRevision: string;
  }): Promise<ProjectFileMoveResult> {
    const captured = await this.requireRevision(input.path, input.expectedRevision);
    const result = {
      source: input.path,
      destination: input.destination,
      kind: captured.observation.kind
    };
    if (input.path === input.destination) return result;
    if (contains(input.path, input.destination))
      throw new ProjectError('project_file_invalid_path', '不能将文件夹移动到自身内部。');
    for (const node of captured.nodes)
      if (!this.port.allowed(input.destination + node.path.slice(input.path.length)))
        throw new ProjectError('project_file_invalid_path', '目标路径无效或超过目录深度上限。');
    const source = await this.port.path(this.access, input.path);
    const target = await this.port.path(this.access, input.destination);
    await this.requireAbsent(target);
    const parent = await lstat(dirname(target));
    await this.port.moving(captured.nodes, input.destination);
    await this.requireRevision(input.path, input.expectedRevision);
    await this.port.path(this.access, input.destination);
    const latestParent = await lstat(dirname(target));
    if (latestParent.dev !== parent.dev || latestParent.ino !== parent.ino) throw conflict();
    await this.requireAbsent(target);
    await this.access.validate();
    await rename(source, target);
    return result;
  }
  async remove(input: { path: string; expectedRevision: string }) {
    const captured = await this.requireRevision(input.path, input.expectedRevision);
    // Recheck each member and remove directories non-recursively. A newly added
    // child makes rmdir fail instead of silently deleting unobserved contents.
    for (const node of [...captured.nodes].reverse()) {
      const absolute = await this.port.path(this.access, node.path);
      const current = await lstat(absolute);
      if (current.dev !== node.dev || current.ino !== node.ino) throw conflict();
      if (node.kind === 'file') {
        const content = await this.port.bytes(this.access, node.path);
        if (!content || createHash('sha256').update(content.bytes).digest('hex') !== node.digest)
          throw conflict();
      }
      await this.access.validate();
      if (node.kind === 'directory') {
        await rmdir(absolute);
      } else await rm(absolute);
      await this.port.removed([node]);
    }
    return { path: input.path, kind: captured.observation.kind };
  }
}
