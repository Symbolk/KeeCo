import { realpath, writeFile } from 'node:fs/promises';
import { join, relative, isAbsolute } from 'node:path';
import {
  macosSystemReadRoots,
  seatbeltAvailable,
  seatbeltConfineProfile
} from './sandbox-policy.js';

/**
 * A broker starts the signed native runtime; it does not get project write
 * access. ACP file writes are performed by KeeCo's separately authorized file
 * host. Native model mode retains runtime-owned authentication and HTTPS.
 * KeeCo model mode permits only owned relay ports; content policy remains
 * the model gateway's responsibility, not a claim made by this OS profile.
 */
export async function nativeDesktopProfile(input: {
  allowRuntimeChildren?: boolean;
  /** KeeCo model mode has no direct provider egress, only invocation-owned ports. */
  outboundPorts?: number[];
  directory: string;
  project: string;
  executable: string;
  runtimeExecutable: string;
  /** Explicit trusted launcher scripts; never grants an executable directory. */
  execEntrypoints?: string[];
  readRoots: string[];
  stateRoots: string[];
  socketRoot: string;
}) {
  if (!seatbeltAvailable()) throw new Error('external_agent_isolation_unavailable');
  const project = await realpath(input.project);
  const entries = await Promise.all((input.execEntrypoints ?? []).map((path) => realpath(path)));
  const writes = await Promise.all(
    [input.directory, input.socketRoot, ...input.stateRoots].map((path) => realpath(path))
  );
  for (const path of writes) {
    for (const relationship of [relative(path, project), relative(project, path)])
      if (!relationship || (!relationship.startsWith('..') && !isAbsolute(relationship)))
        throw new Error('external_agent_native_profile_overlaps_project');
  }
  const reads = (
    await Promise.all(
      [...macosSystemReadRoots(), project, ...writes, ...input.readRoots].map((path) =>
        realpath(path)
      )
    )
  ).filter((path) => path !== '/');
  if (input.outboundPorts?.some((port) => !Number.isInteger(port) || port < 1 || port > 65535))
    throw new Error('external_agent_invalid_port');
  const network = input.outboundPorts
    ? input.outboundPorts
        .map((port) => `(allow network-outbound (remote ip "localhost:${port}"))`)
        .join('\n')
    : '(allow network-outbound (remote ip "*:443"))\n(allow network-outbound (remote ip "localhost:*"))';
  const profile =
    seatbeltConfineProfile({
      protectedProjectRoot: project,
      execParams: ['BIN', 'RUNTIME', ...entries.map((_, i) => `ENTRY${i}`)],
      allowProcessFork: input.allowRuntimeChildren === true,
      denyRead: [],
      readRoots: reads,
      writeRoots: writes,
      privateSocketWriteRoot: 1
    }) +
    `
${network}
(allow network-outbound (remote unix-socket (literal "/private/var/run/mDNSResponder")))
(allow network-bind (local ip "localhost:*"))
(allow network-inbound (local ip "localhost:*"))
`;
  const file = join(input.directory, 'native-desktop.sb');
  await writeFile(file, profile, { mode: 0o600, flag: 'wx' });
  const args = [
    '-D',
    `BIN=${await realpath(input.executable)}`,
    '-D',
    `RUNTIME=${await realpath(input.runtimeExecutable)}`,
    '-D',
    `PROJECT_ROOT=${project}`
  ];
  entries.forEach((path, index) => args.push('-D', `ENTRY${index}=${path}`));
  for (const [prefix, paths] of [
    ['R', reads],
    ['W', writes]
  ] as const)
    paths.forEach((path, index) => args.push('-D', `${prefix}${index}=${path}`));
  return { command: '/usr/bin/sandbox-exec', args: [...args, '-f', file, input.executable] };
}
