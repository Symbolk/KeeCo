import { digest } from '@keeco/protocol-mcp';
import { customMcpSchema } from './custom-mcp-connector.js';
import { execFile } from 'node:child_process';
import { constants } from 'node:fs';
import { access, open, realpath, readFile, stat } from 'node:fs/promises';
import { delimiter, isAbsolute, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { parse as parseToml } from 'smol-toml';
import { z } from 'zod';
import { parse as parseJsonc, type ParseError } from 'jsonc-parser';
import {
  mcpFrameworks,
  type DiscoveredMcpService,
  type ExternalAgentAvailability,
  type McpClientInstallations,
  type McpConfiguredPeer,
  type McpFramework
} from '@keeco/contracts';

const exec = promisify(execFile);
// A desktop installation can share MCP even when its agent runner is unavailable.
const clientPrograms: Record<McpFramework, { cli?: string; app?: string }> = {
  codex: { cli: 'codex', app: 'Codex' },
  'claude-code': { cli: 'claude' },
  'claude-desktop': { app: 'Claude' },
  cursor: { cli: 'cursor', app: 'Cursor' },
  opencode: { cli: 'opencode', app: 'OpenCode' },
  'gemini-cli': { cli: 'gemini' },
  'qwen-code': { cli: 'qwen' },
  'copilot-cli': { cli: 'copilot' }
};

export async function detectMcpClientInstallations(
  agents: readonly Pick<ExternalAgentAvailability, 'provider' | 'installed'>[],
  home: string,
  searchPath: string
): Promise<McpClientInstallations> {
  const installations: McpClientInstallations = Object.fromEntries(
    agents.map((agent) => [agent.provider, agent.installed])
  );
  const binDirs = [
    ...new Set([
      ...searchPath.split(delimiter).filter(isAbsolute),
      join(home, '.local', 'bin'),
      join(home, '.npm-global', 'bin')
    ])
  ];
  await Promise.all(
    mcpFrameworks.map(async (framework) => {
      if (installations[framework]) return;
      const { cli, app } = clientPrograms[framework];
      const locations: string[] = [];
      if (cli) {
        const names =
          process.platform === 'win32' ? [cli + '.exe', cli + '.cmd', cli + '.bat'] : [cli];
        for (const dir of binDirs) for (const name of names) locations.push(join(dir, name));
      }
      if (app && process.platform === 'darwin') {
        for (const dir of ['/Applications', join(home, 'Applications')])
          locations.push(join(dir, app + '.app', 'Contents', 'Info.plist'));
      }
      if (app && process.platform === 'win32') {
        for (const dir of [
          join(home, 'AppData', 'Local', 'Programs'),
          process.env.ProgramFiles
        ].filter((p): p is string => !!p))
          locations.push(join(dir, app, app + '.exe'));
      }
      const hits = await Promise.all(
        locations.map(async (file) => {
          try {
            if (!file.endsWith('/Info.plist')) await access(file, constants.X_OK);
            return (await stat(file)).isFile();
          } catch {
            return false;
          }
        })
      );
      installations[framework] = hits.some(Boolean);
    })
  );
  return installations;
}

export interface ListeningEndpoint {
  url: string;
  pid?: number;
  process?: string;
  version?: string;
  protocolVersion?: string;
}
export async function localListeningUrls(): Promise<ListeningEndpoint[]> {
  const platform = process.platform;
  const [command, args] =
    platform === 'win32'
      ? (['netstat', ['-ano']] as const)
      : platform === 'linux'
        ? (['ss', ['-H', '-ltnp']] as const)
        : (['lsof', ['-nP', '-iTCP', '-sTCP:LISTEN', '-Fpcn']] as const);
  let stdout: string;
  try {
    ({ stdout } = await exec(command, [...args], { timeout: 3000, maxBuffer: 2_000_000 }));
  } catch (cause) {
    if (platform === 'linux' && (cause as NodeJS.ErrnoException).code === 'ENOENT') {
      const [v4, v6] = await Promise.all([
        readFile('/proc/net/tcp', 'utf8'),
        readFile('/proc/net/tcp6', 'utf8').catch(() => '')
      ]);
      const endpoints = new Set<string>();
      for (const line of (v4 + '\n' + v6).trim().split('\n')) {
        const fields = line.trim().split(/\s+/);
        if (fields[3] !== '0A') continue;
        const [ip, hex] = fields[1]!.split(':');
        const ipv4 = ip?.length === 8 && (ip === '00000000' || ip.endsWith('7F'));
        const ipv6 =
          ip === '00000000000000000000000000000000' || ip === '00000000000000000000000001000000';
        if (!hex || (!ipv4 && !ipv6)) continue;
        const host = ipv6
          ? '[::1]'
          : ip === '00000000'
            ? '127.0.0.1'
            : ip!
                .match(/../g)!
                .reverse()
                .map((byte) => parseInt(byte, 16))
                .join('.');
        endpoints.add('http://' + host + ':' + parseInt(hex, 16) + '/mcp');
      }
      return [...endpoints].map((url) => ({ url }));
    }
    throw cause;
  }
  const urls = new Map<string, ListeningEndpoint>();
  let pid: number | undefined;
  let processName: string | undefined;
  for (const line of stdout.split('\n')) {
    const fields = line.trim().split(/\s+/);
    if (platform === 'win32') pid = Number(fields[4]);
    else if (platform === 'linux') {
      const source = /users:\(\("([^"]+)",pid=(\d+)/.exec(line);
      pid = Number(source?.[2]);
      processName = source?.[1];
    } else if (line.startsWith('p')) {
      pid = Number(line.slice(1));
      processName = undefined;
    } else if (line.startsWith('c')) processName = line.slice(1, 161);

    const address =
      platform === 'win32'
        ? fields[0] === 'TCP' && (fields[2] === '0.0.0.0:0' || fields[2] === '[::]:0')
          ? fields[1]
          : ''
        : platform === 'linux'
          ? fields[3]
          : line.startsWith('n')
            ? line.slice(1)
            : '';
    const match = /^(127\.\d+\.\d+\.\d+|0\.0\.0\.0|\*|\[::\]|\[::1\]):(\d+)$/.exec(address ?? '');
    if (!match) continue;
    const hosts =
      match[1] === '*'
        ? ['127.0.0.1', '[::1]']
        : [match[1] === '0.0.0.0' ? '127.0.0.1' : match[1] === '[::]' ? '[::1]' : match[1]];
    for (const host of hosts) {
      const url = 'http://' + host + ':' + match[2] + '/mcp';
      urls.set(url, {
        url,
        ...(pid && Number.isSafeInteger(pid) ? { pid } : {}),
        ...(processName ? { process: processName } : {})
      });
    }
  }
  return [...urls.values()];
}

// The upstream HTTP transport protects initialize itself. Check its public HTTP
// contract before offering an address for authorization. No credentials are read by discovery.
async function isProtectedLinKeeMem(url: URL, signal: AbortSignal) {
  const options = { redirect: 'error', credentials: 'omit', signal } as const;
  const handshake = await fetch(url, {
    ...options,
    method: 'OPTIONS',
    headers: { origin: 'http://localhost' }
  });
  const headers = new Set(
    (handshake.headers.get('access-control-allow-headers') ?? '').toLowerCase().split(/,\s*/)
  );
  await handshake.body?.cancel();
  if (
    handshake.status !== 204 ||
    !['authorization', 'mcp-session-id', 'mcp-protocol-version', 'mcp-method', 'mcp-name'].every(
      (name) => headers.has(name)
    )
  )
    return false;
  const health = await fetch(new URL('/health', url), options);
  try {
    if (!health.ok || !health.headers.get('content-type')?.includes('application/json'))
      return false;
    const size = Number(health.headers.get('content-length'));
    if (!size || size > 128) return false;
    const data = await health.json();
    return data?.ok === true && Object.keys(data).length === 1;
  } finally {
    if (!health.bodyUsed) await health.body?.cancel();
  }
}

async function probe(url: string): Promise<(DiscoveredMcpService & ListeningEndpoint) | undefined> {
  const endpoint = new URL(url);
  if (
    endpoint.protocol !== 'http:' ||
    !/^(127(?:\.\d{1,3}){3}|\[::1\])$/.test(endpoint.hostname) ||
    endpoint.username ||
    endpoint.password
  )
    return;
  let bearerChallenge = false;
  const deadline = AbortSignal.timeout(1500);
  const client = new Client(
    { name: 'KeeCo registry', version: '1' },
    { versionNegotiation: { mode: 'auto' } }
  );
  const transport = new StreamableHTTPClientTransport(endpoint, {
    requestInit: { redirect: 'error', credentials: 'omit' },
    async fetch(input, init) {
      if (String(input) !== endpoint.href) throw Error('discovery_endpoint_changed');
      const signal = init?.signal ? AbortSignal.any([init.signal, deadline]) : deadline;
      const res = await fetch(input, { ...init, signal, redirect: 'error', credentials: 'omit' });
      if (res.status === 401 && /^Bearer(?:$|\s)/i.test(res.headers.get('www-authenticate') ?? ''))
        bearerChallenge = true;
      let bytes = 0;
      const bounded = res.body?.pipeThrough(
        new TransformStream<Uint8Array, Uint8Array>({
          transform(chunk, controller) {
            bytes += chunk.length;
            if (bytes > 65536) throw Error('discovery_response_too_large');
            controller.enqueue(chunk);
          }
        })
      );
      return new Response(bounded, {
        status: res.status,
        statusText: res.statusText,
        headers: res.headers
      });
    }
  });
  try {
    await client.connect(transport, { signal: deadline, timeout: 1500 });
    const { name, version } = client.getServerVersion() ?? {};
    return {
      ...(client.getNegotiatedProtocolVersion()
        ? { protocolVersion: client.getNegotiatedProtocolVersion()! }
        : {}),
      name: name?.trim().slice(0, 160) || endpoint.host,
      url,
      ...(version ? { version: version.slice(0, 64) } : {})
    };
  } catch {
    if (
      bearerChallenge &&
      (await isProtectedLinKeeMem(endpoint, AbortSignal.timeout(1500)).catch(() => false))
    )
      return { name: 'LinKeeMem', url, requiresAuthorization: true };
    return undefined;
  } finally {
    if (transport.sessionId && client.getServerVersion())
      await transport.terminateSession().catch(() => {});
    await client.close().catch(() => {});
  }
}

export function localMcpListenerScan(
  listen: () => Promise<(string | ListeningEndpoint)[]> = localListeningUrls
) {
  let cached:
    | Promise<{ listeners: (DiscoveredMcpService & ListeningEndpoint)[]; scanFailed: boolean }>
    | undefined;
  let expires = 0;
  return (refresh = false) => {
    if (!refresh && cached && Date.now() < expires) return cached;
    expires = Date.now() + 60_000;
    cached = (async () => {
      const queue = (await listen()).map((endpoint) =>
        typeof endpoint === 'string' ? { url: endpoint } : endpoint
      );
      const listeners: (DiscoveredMcpService & ListeningEndpoint)[] = [];
      await Promise.all(
        Array.from({ length: Math.min(queue.length, 12) }, async () => {
          for (let endpoint = queue.pop(); endpoint; endpoint = queue.pop()) {
            const server = await probe(endpoint.url);
            if (server) listeners.push({ ...endpoint, ...server });
          }
        })
      );
      return { listeners: listeners.sort((a, b) => a.url.localeCompare(b.url)), scanFailed: false };
    })().catch(() => ({ listeners: [], scanFailed: true }));
    return cached;
  };
}

export function frameworkMcpConfigPath(
  home: string,
  codexProfile: string,
  framework: McpFramework
) {
  return {
    codex: join(codexProfile, 'config.toml'),
    'claude-code': join(home, '.claude.json'),
    'claude-desktop':
      process.platform === 'darwin'
        ? join(home, 'Library/Application Support/Claude/claude_desktop_config.json')
        : process.platform === 'win32'
          ? join(home, 'AppData/Roaming/Claude/claude_desktop_config.json')
          : join(home, '.config/Claude/claude_desktop_config.json'),
    cursor: join(home, '.cursor/mcp.json'),
    opencode: join(home, '.config/opencode/opencode.json'),
    'gemini-cli': join(home, '.gemini/settings.json'),
    'qwen-code': join(home, '.qwen/settings.json'),
    'copilot-cli': join(home, '.copilot/mcp-config.json')
  }[framework];
}

export function frameworkMcpSection(framework: McpFramework) {
  if (framework === 'codex') return 'mcp_servers';
  if (framework === 'opencode') return 'mcp';
  return 'mcpServers';
}

const serverConfig = z.record(z.string(), z.unknown());
export function parseFrameworkMcpConfig(framework: McpFramework, body: string) {
  if (framework === 'codex') return serverConfig.parse(parseToml(body));
  if (!['cursor', 'opencode', 'gemini-cli', 'qwen-code'].includes(framework))
    return serverConfig.parse(JSON.parse(body));
  const errors: ParseError[] = [];
  const parsed = parseJsonc(body, errors, { allowTrailingComma: true });
  if (errors.length) throw Error('invalid_cursor_config');
  return serverConfig.parse(parsed);
}
async function readFrameworkConfig(file: string, base: string, framework: McpFramework) {
  try {
    if ((await realpath(file)) !== join(await realpath(base), file.slice(resolve(base).length + 1)))
      throw Error('unsafe_config_path');
    const handle = await open(
      file,
      constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0)
    );
    let body: string;
    try {
      const stat = await handle.stat();
      if (!stat.isFile() || stat.size > 4_000_000) throw Error('invalid_config_file');
      const buffer = Buffer.alloc(stat.size + 1);
      let count = 0;
      while (count < buffer.length) {
        const read = await handle.read(buffer, count, buffer.length - count, null);
        if (!read.bytesRead) break;
        count += read.bytesRead;
      }
      if (count !== stat.size) throw Error('config_changed');
      body = buffer.subarray(0, count).toString();
    } finally {
      await handle.close();
    }
    return parseFrameworkMcpConfig(framework, body);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw err;
  }
}

export async function readFrameworkMcpSnapshot(
  home: string,
  codexProfile: string,
  framework: McpFramework,
  programs: readonly { id: string; entry: string; args?: readonly string[] }[] = []
) {
  const file = frameworkMcpConfigPath(home, codexProfile, framework);
  const paths = framework === 'opencode' ? [file, file + 'c'] : [file];
  const entries = new Map<string, Record<string, unknown>>();
  let found = false;
  try {
    for (const path of paths) {
      const config = await readFrameworkConfig(
        path,
        framework === 'codex' ? codexProfile : home,
        framework
      );
      if (!config) continue;
      found = true;
      const servers = serverConfig.parse(config[frameworkMcpSection(framework)] ?? {});
      for (const [name, raw] of Object.entries(servers)) {
        const entry = serverConfig.safeParse(raw);
        if (!entry.success || !name.trim() || name.length > 160) continue;
        // OpenCode combines the JSON and JSONC user configuration, including per-server overrides.
        entries.set(name, { ...entries.get(name), ...entry.data });
      }
    }
    const peers: McpConfiguredPeer[] = [];
    const registrations = new Map<string, z.infer<typeof customMcpSchema>>();
    for (const [name, value] of entries) {
      const common = {
        framework,
        name,
        enabled: value.enabled !== false && value.disabled !== true
      };
      const splitUrls = framework === 'gemini-cli' || framework === 'qwen-code';
      const address = splitUrls ? (value.httpUrl ?? value.url) : value.url;
      let peer: McpConfiguredPeer;
      if (typeof address === 'string' && URL.canParse(address)) {
        const url = new URL(address);
        if (!['http:', 'https:'].includes(url.protocol)) continue;
        peer = {
          ...common,
          transport: value.type === 'sse' || (splitUrls && !value.httpUrl) ? 'sse' : 'http',
          origin: url.origin
        };
      } else if (
        typeof value.command === 'string' ||
        (framework === 'opencode' && value.type === 'local' && Array.isArray(value.command))
      ) {
        peer = { ...common, transport: 'stdio' };
      } else continue;
      peers.push(peer);
      if (!peer.enabled) continue;
      // Registration creates a disabled connector. Credential material stays in the source file.
      let target;
      if (peer.transport === 'stdio') {
        const command = Array.isArray(value.command) ? value.command[0] : value.command;
        const args = Array.isArray(value.command) ? value.command.slice(1) : (value.args ?? []);
        const program = programs.find(
          (p) => p.entry === command && JSON.stringify(p.args ?? []) === JSON.stringify(args)
        );
        if (program && !value.cwd) target = { transport: 'stdio', command: program.id, args: [] };
      } else if (peer.transport === 'http' && typeof address === 'string') {
        const url = new URL(address);
        if (
          !url.username &&
          !url.password &&
          !url.search &&
          !url.hash &&
          (url.protocol === 'https:' ||
            ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) &&
          !/[{}$]/.test(address)
        )
          target = { transport: 'streamable-http', url: url.href };
      }
      if (!target) continue;
      // Scope by source configuration, so changes never reuse consent given to different bytes.
      const input = customMcpSchema.safeParse({
        ...target,
        name,
        idempotencyKey: 'framework-mcp:' + digest([name, target, value])
      });
      if (input.success) registrations.set(name, input.data);
    }
    return { peers, found, registrations };
  } catch {
    throw Object.assign(Error('无法读取所选框架的 MCP 配置。'), {
      statusCode: 422,
      applicationPublicMessage: '无法读取所选框架的 MCP 配置。'
    });
  }
}

export async function frameworkMcpConnections(
  home: string,
  codexProfile: string,
  framework: McpFramework
) {
  const { peers, found } = await readFrameworkMcpSnapshot(home, codexProfile, framework);
  return { peers, found };
}
