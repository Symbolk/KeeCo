import type { ProjectFileView } from '@keeco/contracts';

type ProjectFileRequest = (
  path: string,
  body?: Record<string, unknown>
) => Promise<{ status: number; data: unknown }>;

export function checkSharedProjectFile(
  projectId: string,
  first: ProjectFileRequest,
  second: ProjectFileRequest
): Promise<{ entry: string; file: ProjectFileView; text: string }>;
