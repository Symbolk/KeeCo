import { z } from 'zod';
import { projectFilePathSchema, type NativeToolDispatchReference } from '@keeco/contracts';
import type { BuiltinToolContribution } from '../types.js';

const waitMs = z.number().int().min(0).max(10_000).optional();
const host = z
  .string()
  .max(253)
  .regex(/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/);
export const shellRunSchema = z
  .strictObject({
    fileRootId: z
      .uuidv7()
      .optional()
      .describe(
        'For a session folder, supply this fileRootId and omit projectId. Exactly one root identity is required.'
      ),
    projectId: z
      .uuidv7()
      .optional()
      .describe(
        'For a project, supply this projectId from keeco.project-context.v1 and omit fileRootId. Exactly one root identity is required.'
      ),
    folderRevision: z
      .number()
      .int()
      .nonnegative()
      .describe('files.folderRevision from that same snapshot'),
    script: z
      .string()
      .min(1)
      .max(32_768)
      .regex(/\S/, 'Supply a nonblank shell script.')
      .regex(/^[^\0]*$/, 'Shell scripts cannot contain NUL characters.'),
    cwd: projectFilePathSchema.optional(),
    httpsHosts: z
      .array(host)
      .min(1)
      .max(8)
      .optional()
      .describe('Exact HTTPS hostnames for this script. Omit for offline execution.'),
    timeoutMs: z.number().int().min(1000).max(600_000).optional(),
    waitMs
  })
  .refine(
    (input) => Boolean(input.fileRootId) !== Boolean(input.projectId),
    'Supply exactly one of projectId (from keeco.project-context.v1) or fileRootId (from keeco.session-folder.v1); keep folderRevision from the same snapshot. The script was not executed.'
  )
  // Zod refinements are not exported to JSON Schema. Keep the same exclusive
  // choice in discovery, MCP and the harness's pre-dispatch validator.
  .meta({ oneOf: [{ required: ['projectId'] }, { required: ['fileRootId'] }] });
const outputOffset = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const outputCursor = z.strictObject({ stdout: outputOffset, stderr: outputOffset });
export type ShellOutputCursor = z.infer<typeof outputCursor>;
export const shellWaitSchema = z.strictObject({
  executionId: z.uuidv7(),
  waitMs,
  after: outputCursor.optional()
});
export const shellStopSchema = z.strictObject({ executionId: z.uuidv7() });
export type ProjectShellRequest = Omit<
  z.infer<typeof shellRunSchema>,
  'projectId' | 'fileRootId' | 'folderRevision'
>;
export interface ProjectShellScope {
  actor: { tenantId: string; userId: string };
  projectId: string;
  sessionId: string;
  runId: string;
  callId: string;
  root: string;
  folderRevision: number;
  sourceDigest?(): Promise<string>;
  validate(): Promise<void>;
}
export interface ProjectShell {
  invoke(
    capability: ShellCapability,
    native: NativeToolDispatchReference,
    signal?: AbortSignal
  ): Promise<object>;
}
declare module '@keeco/cordis' {
  interface Context {
    shell: ProjectShell;
  }
}

const definitions = [
  {
    id: 'project.shell.run',
    sideEffect: 'external-unknown',
    activity: 'command',
    description:
      '在当前绑定的本机项目目录执行命令或脚本，改动直接保存。Execute a POSIX shell script (terminal, bash, git clone, build, test) in the real project. Every call requires folderRevision and exactly one root identity: projectId from keeco.project-context.v1 for a project, or fileRootId from keeco.session-folder.v1 for a session folder. Do not omit both or send both. Omit cwd for project root. For a requested public HTTPS clone, pass the exact repository hostname in httpsHosts. Use POSIX shell commands and pipelines. macOS tools requiring posix_spawn, including npm lifecycle subprocesses, need the isolated project.process.run environment. Root .git is protected; use project.git tools for its metadata. Output is bounded. If running, use project.shell.wait with executionId until a terminal status and inspect exitCode. Do not launch a second copy.',
    schema: shellRunSchema
  },
  {
    id: 'project.shell.wait',
    sideEffect: 'none',
    description:
      'Read bounded stdout/stderr and current exit status of a project shell execution in this session. waitMs controls only this poll. Pass the previous nextCursor as after to receive only new output. Omit after to read retained output.',
    schema: shellWaitSchema
  },
  {
    id: 'project.shell.stop',
    sideEffect: 'idempotent',
    description:
      'Stop an existing project shell execution in this session and return its final status. Files already written remain in the project.',
    schema: shellStopSchema
  }
] as const;
export type ShellCapability = (typeof definitions)[number]['id'];

export function projectShellTools(shell: ProjectShell): BuiltinToolContribution[] {
  return definitions.map((definition) => ({
    ...definition,
    async run(_input, run, signal, dispatch) {
      const native = dispatch?.native;
      if (!native || native.runId !== run.id || native.callId !== 'tool:' + dispatch?.callId)
        throw Error('project_shell_dispatch_invalid');
      return { ...(await shell.invoke(definition.id, native, signal)) };
    }
  }));
}
