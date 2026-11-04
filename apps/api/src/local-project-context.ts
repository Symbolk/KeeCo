import type { ProjectApplicationGuard } from '@keeco/plugins/builtin/projects';
import type { ProjectContextSource } from '@keeco/execution-plane';
import type {
  SqliteProjects,
  SqliteProjectFiles,
  SqliteProjectMaterials
} from '@keeco/plugins/builtin/sessions';

/** Metadata only. Directory discovery and content reads still require tool authorization. */
export function localProjectContextSource(options: {
  projects: SqliteProjects;
  application?: ProjectApplicationGuard;
  files: Pick<SqliteProjectFiles, 'target'>;
  materials: Pick<SqliteProjectMaterials, 'list'>;
}): ProjectContextSource {
  return async (actor, sessionId, signal) => {
    signal?.throwIfAborted();
    let target;
    try {
      target = await options.files.target(actor, sessionId);
    } catch (error) {
      if (error instanceof Error && error.message === 'project_session_required') return null;
      throw error;
    }
    const read = async () => {
      const project = await options.projects.get(actor, target.projectId);
      const materials = await options.materials.list(actor, project.id);
      signal?.throwIfAborted();
      return {
        format: 'keeco.project-context.v1' as const,
        projectId: project.id,
        name: project.name,
        description: project.description,
        lifecycle: project.lifecycle,
        materials: materials
          .filter((m) => m.lifecycle === 'active')
          .map((m) => ({
            id: m.id,
            kind: m.kind,
            title: m.title,
            format: m.format,
            pinnedVersion: m.pinnedVersion,
            source: m.source
          })),
        files: {
          storage: project.localFolder ? ('local-folder' as const) : ('managed' as const),
          folderRevision: project.folderRevision ?? 0,
          instructions:
            '当前会话属于此项目。项目文件与聊天附件、已接入资料是不同来源；附件或资料为空不能说明项目没有文件。用户询问项目中的文件时，先发现并调用 project.files.list，从根目录开始，按返回的子目录继续查找；不要猜测文件名或要求重复上传。文本用 project.files.read 读取。本地文件夹中的 PPTX、PDF、DOCX、XLSX 可用 data.ingest({projectPath:实际相对路径}) 接入，再用 data.query 分析。仅在实际查找后报告未找到，权限或读取失败须说明真实原因；目录截断不等于完整清单。'
        }
      };
    };
    return options.application
      ? options.application.withPermissions(actor, ['projects.read'], read)
      : read();
  };
}
