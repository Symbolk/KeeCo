import type { LocalCodeFiles } from '@keeco/plugins/builtin/project-files';
import type { AttachmentTextExtraction } from '@keeco/plugins/builtin/office';
import {
  dataSheetSnapshot,
  textDigest,
  type DataResourceOwner,
  type VersionRef
} from '@keeco/plugins/builtin/data';

export interface DataProjectFilesPort {
  files: Pick<LocalCodeFiles, 'readBytes' | 'sourcePath' | 'list'>;
  target(
    actor: { tenantId: string; userId: string },
    sessionId: string
  ): Promise<{ projectId: string }>;
  extract(
    name: string,
    content: Uint8Array,
    signal?: AbortSignal
  ): Promise<AttachmentTextExtraction>;
}

/** The original stays in its folder. Each use rechecks the session, grants and source version. */
export function localDataProjectFiles(options: {
  port: DataProjectFilesPort;
  actor: { tenantId: string; userId: string };
  sessionId: string;
  signal: AbortSignal;
  authorize(path: string, operation?: 'read' | 'list'): Promise<void>;
}) {
  const target = () => options.port.target(options.actor, options.sessionId);
  const read = async (path: string) => {
    options.signal.throwIfAborted();
    await options.authorize(path);
    const { projectId } = await target();
    const file = await options.port.files.readBytes(options.actor, projectId, path);
    const source: VersionRef = {
      resource: { kind: 'keeco', owner: 'project-file', entityId: file.fileId },
      revision: String(file.file.version),
      digest: `sha256:${file.file.digest}`,
      readMode: 'conditional'
    };
    let text: string;
    if (/\.(pdf|docx|xlsx|pptx)$/i.test(path)) {
      const parsed = await options.port.extract(path, file.bytes, options.signal);
      if (parsed.contentDigest !== source.digest || parsed.parseDigest !== textDigest(parsed.text))
        throw new Error('data_source_changed');
      if (parsed.truncated) throw new Error('data_project_file_partial_extraction');
      source.extraction = { digest: parsed.parseDigest, parserVersion: parsed.parserVersion };
      text =
        /\.xlsx$/i.test(path) && parsed.sheets ? dataSheetSnapshot(parsed.sheets) : parsed.text;
      if (/\.xlsx$/i.test(path)) {
        if (!parsed.sheets) throw new Error('data_sheet_structure_unavailable');
        source.extraction = { digest: textDigest(text), parserVersion: 'office-sheets-v1' };
      }
    } else {
      if (file.bytes.includes(0)) throw new Error('data_source_format_unsupported');
      text = new TextDecoder('utf-8', { fatal: true }).decode(file.bytes);
    }
    await options.authorize(path);
    if ((await target()).projectId !== projectId) throw new Error('data_project_changed');
    // Parsing may outlive a filesystem edit or folder rebind; verify the actual bytes again.
    const current = await options.port.files.readBytes(
      options.actor,
      projectId,
      path,
      file.file.version
    );
    if (current.fileId !== file.fileId || current.file.digest !== file.file.digest)
      throw new Error('data_source_changed');
    return { name: path, text, source };
  };
  const fromSource = async (source: VersionRef) => {
    if (
      source.resource.kind !== 'keeco' ||
      source.resource.owner !== 'project-file' ||
      source.readMode !== 'conditional'
    )
      throw new Error('data_source_unsupported');
    const { projectId } = await target();
    const path = await options.port.files.sourcePath(
      options.actor,
      projectId,
      source.resource.entityId
    );
    const current = await read(path);
    if (
      current.source.revision !== source.revision ||
      current.source.digest !== source.digest ||
      current.source.extraction?.digest !== source.extraction?.digest ||
      current.source.extraction?.parserVersion !== source.extraction?.parserVersion
    )
      throw new Error('data_source_changed');
    return current;
  };
  const resources: DataResourceOwner = {
    async authorizeRead(_inv, source) {
      if (source.resource.kind !== 'keeco' || source.resource.owner !== 'project-file')
        throw new Error('data_source_unsupported');
      const { projectId } = await target();
      const path = await options.port.files.sourcePath(
        options.actor,
        projectId,
        source.resource.entityId
      );
      await options.authorize(path);
      if ((await target()).projectId !== projectId) throw new Error('data_project_changed');
    },
    read: async (_inv, source) => (await fromSource(source)).text
  };
  const visible = async (source: VersionRef) => {
    if (source.resource.kind !== 'keeco' || source.resource.owner !== 'project-file') return false;
    try {
      const { projectId } = await target();
      await options.port.files.sourcePath(options.actor, projectId, source.resource.entityId);
      return true;
    } catch (error) {
      if (
        error instanceof Error &&
        (error.message === 'project_session_required' ||
          ('code' in error && error.code === 'project_file_not_found'))
      )
        return false;
      throw error;
    }
  };
  return {
    read,
    fromSource,
    resources,
    visible,
    target,
    list: async (path: string) => {
      await options.authorize(path, 'list');
      const { projectId } = await target();
      const listing = await options.port.files.list(options.actor, projectId, path);
      await options.authorize(path, 'list');
      if ((await target()).projectId !== projectId) throw new Error('data_project_changed');
      return listing;
    }
  };
}
