import { z } from 'zod';
import { decodeUtf8, finding, sanitizeSegment, sourceFingerprint } from './util.js';
import type {
  EcosystemParseResult,
  ImportFinding,
  ParsedCapability,
  RawEcosystemBundle
} from '../local-preview/formats/types.js';

/**
 * MCP server descriptor parser (legacy `pluginruntime` descriptor codec
 * shape). Static classification only. Fail-closed transport rule: a
 * `command`/stdio descriptor asks this process to spawn a local executable —
 * that is the isolated host's job (P07), so it blocks here. Remote (`url`)
 * descriptors are classifiable; their tools map to capabilities, with any
 * effect token outside the contracts enum recorded as 'external-unknown'.
 * Environment values are NEVER recorded — only key names (secret hygiene).
 */

const componentKeySchema = z.string().regex(/^[a-z][a-z0-9_.-]{0,127}$/);

const mcpServerSchema = z.strictObject({
  protocol: z.literal('mcp'),
  type: z.string().max(40).optional(),
  command: z.string().max(500).optional(),
  args: z.array(z.string().max(500)).max(128).optional(),
  cwd: z.string().max(500).optional(),
  environment: z.record(z.string(), z.string()).optional(),
  url: z.string().max(1000).optional(),
  oauthResource: z.string().max(500).optional(),
  httpHeaders: z.record(z.string(), z.string()).optional(),
  connectionHeaders: z.record(z.string(), z.string()).optional(),
  connection: z.string().max(40).optional(),
  tools: z
    .array(
      z.strictObject({
        name: componentKeySchema,
        description: z.string().min(1).max(4096),
        inputSchema: z.record(z.string(), z.unknown()),
        outputSchema: z.record(z.string(), z.unknown()),
        effect: componentKeySchema
      })
    )
    .max(128)
    .optional(),
  startupTimeoutSeconds: z.number().int().positive().max(3600).optional(),
  toolTimeoutSeconds: z.number().int().positive().max(3600).optional()
});

function mapEffect(
  effect: string,
  toolName: string,
  findings: ImportFinding[]
): ParsedCapability['sideEffect'] {
  if (effect === 'none') return 'none';
  if (effect === 'idempotent') return 'idempotent';
  findings.push(
    finding(
      'unrecognized_effect',
      'warn',
      `Tool "${toolName}" declares effect "${effect}" outside the known vocabulary; classified external-unknown.`
    )
  );
  return 'external-unknown';
}

export function parseMcpServer(bundle: RawEcosystemBundle): EcosystemParseResult {
  const file = bundle.files.find((candidate) => candidate.path.endsWith('.json'));
  if (!file) {
    return {
      ok: false,
      error: 'no server descriptor in bundle',
      findings: [
        finding('missing_descriptor', 'block', 'Bundle holds no MCP server descriptor JSON.')
      ]
    };
  }
  const text = decodeUtf8(file.content);
  if (text === null) {
    return {
      ok: false,
      error: 'descriptor is not valid UTF-8',
      findings: [finding('invalid_utf8', 'block', 'Descriptor is not valid UTF-8.')]
    };
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return {
      ok: false,
      error: 'descriptor is not valid JSON',
      findings: [finding('invalid_json', 'block', 'Descriptor is not valid JSON.')]
    };
  }
  const parsed = mcpServerSchema.safeParse(raw);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((issue) => `${issue.path.join('.') || 'root'}: ${issue.message}`)
      .join('; ');
    return {
      ok: false,
      error: `descriptor rejected: ${issues}`,
      findings: [finding('schema_violation', 'block', `Descriptor rejected: ${issues}`)]
    };
  }
  const server = parsed.data;
  const findings: ImportFinding[] = [];

  const url = server.url?.trim() ?? '';
  const command = server.command?.trim() ?? '';
  if (command !== '') {
    findings.push(
      finding(
        'local_process_transport',
        'block',
        `Descriptor spawns local process "${command}"; the isolated host (P07) owns execution, so this is not auto-allowed.`
      )
    );
  } else if (url === '') {
    findings.push(
      finding(
        'missing_transport',
        'block',
        'Descriptor declares neither a remote url nor a command.'
      )
    );
  } else if (!/^https:\/\//.test(url)) {
    findings.push(finding('insecure_transport', 'block', `Remote endpoint "${url}" is not https.`));
  }

  const environmentKeys = Object.keys(server.environment ?? {});
  if (environmentKeys.length > 0) {
    findings.push(
      finding(
        'environment_declared',
        'info',
        `Environment variable name(s) recorded (${environmentKeys.join(', ')}); values are never stored.`
      )
    );
  }

  const serverKey = sanitizeSegment(bundle.slug ?? 'server');
  const capabilities: ParsedCapability[] = [];
  const seenTools = new Set<string>();
  for (const tool of server.tools ?? []) {
    if (seenTools.has(tool.name)) {
      findings.push(finding('duplicate_tool', 'block', `Duplicate tool name "${tool.name}".`));
      continue;
    }
    seenTools.add(tool.name);
    // Ledger capability segments allow only [a-z0-9-]; fold underscores/dots.
    const toolSegment = sanitizeSegment(tool.name).replace(/[_.]/g, '-');
    const capabilityId = `mcp.${serverKey === '' ? 'server' : serverKey}.${toolSegment}`;
    if (!/^[a-z][a-z0-9-]{0,7}(?:\.[a-z0-9][a-z0-9-]{0,39})+$/.test(capabilityId)) {
      findings.push(
        finding(
          'unmappable_tool',
          'warn',
          `Tool "${tool.name}" cannot map onto a ledger capability id; dropped from the index.`
        )
      );
      continue;
    }
    capabilities.push({
      id: capabilityId,
      version: bundle.version ?? '0.0.0',
      sideEffect: mapEffect(tool.effect, tool.name, findings),
      origin: `mcp.tool:${tool.name}`
    });
  }
  if ((server.tools ?? []).length === 0) {
    findings.push(finding('no_tools', 'warn', 'Descriptor declares no tools; nothing to index.'));
  }

  const version = bundle.version ?? '0.0.0';
  if (!bundle.version) {
    findings.push(
      finding(
        'version_unspecified',
        'info',
        'No version supplied by the market; recorded as 0.0.0.'
      )
    );
  }

  const sourceDigest = sourceFingerprint(['mcp', serverKey, version], bundle.files);
  return {
    ok: true,
    pkg: {
      market: 'mcp',
      source: 'mcp',
      name: serverKey === '' ? 'mcp-server' : `mcp-${serverKey}`,
      version,
      license: bundle.license ?? null,
      capabilities,
      findings,
      assets: [],
      dependencies: [],
      skippedFiles: [],
      sourceDigest
    }
  };
}
