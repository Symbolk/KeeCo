import { readFile, stat } from 'node:fs/promises';
import { isIP } from 'node:net';
import { isAbsolute, resolve } from 'node:path';
import { parse } from 'yaml';
import { z } from 'zod';
import { PlatformPluginConfiguration } from './plugin-configuration.js';
export {
  platformPluginConfiguration,
  platformPluginSettings,
  isPlatformPluginSettingsKey,
  PlatformPluginConfiguration
} from './plugin-configuration.js';

const host = z.enum(['127.0.0.1', '::1', '0.0.0.0']);
const port = z.number().int().min(1).max(65535);

/** Startup-only overlays for trusted Cordis rows. Code replacement and new
 * rows require a separately verified publication, never a YAML specifier. */
const compositionPatchSchema = z.strictObject({
  id: z.string().min(1).max(200),
  disabled: z.boolean().nullable().optional(),
  config: z.json().optional(),
  isolate: z.record(z.string().min(1), z.union([z.literal(true), z.string().min(1)])).optional()
});

/** Explicit context strategy; legacy length fields never impose truncation. */
export const agentContextSettingsSchema = z
  .strictObject({
    strategy: z
      .string()
      .regex(/^[a-z0-9][a-z0-9._-]*$/)
      .max(128)
      .default('full'),
    maxCharacters: z.number().int().min(256).max(2_000_000).default(65_536),
    summaryCharacters: z.number().int().min(64).max(32_768).default(4_096),
    maxInputTokens: z.number().int().min(256).max(2_000_000).optional(),
    reservedOutputTokens: z.number().int().nonnegative().default(0),
    contributorTimeoutMs: z.number().int().min(1).max(60_000).default(10_000)
  })
  .refine((value) => value.summaryCharacters < value.maxCharacters, {
    message: 'summaryCharacters must be smaller than maxCharacters',
    path: ['summaryCharacters']
  })
  .refine(
    (value) =>
      value.maxInputTokens === undefined || value.reservedOutputTokens < value.maxInputTokens,
    {
      message: 'reservedOutputTokens must be smaller than maxInputTokens',
      path: ['reservedOutputTokens']
    }
  );

/**
 * S3-compatible object storage connection (RustFS self-hosted path-style /
 * Alibaba Cloud OSS virtual-hosted). Credentials are operator secrets and
 * belong in gitignored local YAML only; they are never logged. `defaultPrefix`
 * scopes each consumer to its own key namespace inside the bucket.
 */
const s3Connection = (defaultPrefix: string) =>
  z.strictObject({
    /** RustFS: http://127.0.0.1:9000 (path-style). OSS:
     *  https://oss-<region>.aliyuncs.com or …-internal… (virtual-hosted). */
    endpoint: z
      .string()
      .url()
      .refine((v) => /^https?:\/\//.test(v)),
    /** RustFS accepts any region (default us-east-1); OSS requires the
     *  bucket region, e.g. cn-hangzhou. */
    region: z.string().min(1).max(64).default('us-east-1'),
    bucket: z
      .string()
      .regex(/^[a-z0-9][a-z0-9.-]{1,61}$/)
      .max(63),
    /** Logical key prefix inside the bucket. */
    prefix: z
      .string()
      .regex(/^[a-z0-9][a-z0-9/-]{0,254}$/)
      .default(defaultPrefix),
    /** true for RustFS/MinIO (bucket in path); false for OSS (bucket in
     *  hostname, virtual-hosted addressing). */
    forcePathStyle: z.boolean().default(true),
    /** Operator secret; gitignored local YAML only. */
    accessKeyId: z.string().min(1).max(128),
    /** Operator secret; gitignored local YAML only. */
    secretAccessKey: z.string().min(1).max(128),
    timeoutMs: z.number().int().min(1_000).max(120_000).default(30_000)
  });

export const configSchema = z.strictObject({
  /** Benchmark-specific deployment settings are validated by their Cordis plugin. */
  evaluation: z.strictObject({ skillsbench: z.unknown().optional() }).optional(),
  /** Persistent encrypted online Cordis settings, shared by all service roles.
   * Only deployment configuration can set this path. */
  pluginConfigurationFile: z.string().refine(isAbsolute).optional(),
  /** Additional provider counting is opt-in and shares the authorized generation destination. */
  modelGateway: z
    .strictObject({
      contextBudget: z.strictObject({
        providerCountingBaseUrls: z
          .array(
            z
              .string()
              .url()
              .refine((value) => {
                const url = URL.parse(value);
                return (
                  !!url &&
                  ['http:', 'https:'].includes(url.protocol) &&
                  !url.username &&
                  !url.password &&
                  !url.search &&
                  !url.hash
                );
              }, 'Expected an HTTP(S) provider base without credentials, query or fragment')
          )
          .max(128)
          .default([]),
        reservedOutputTokens: z.number().int().nonnegative().optional(),
        countingTimeoutMs: z.number().int().min(1).max(60_000).default(5000)
      })
    })
    .optional(),
  server: z
    .strictObject({
      host: host.default('127.0.0.1'),
      port: port.default(4310),
      trustedProxyAddresses: z
        .array(z.string().refine((value) => isIP(value) !== 0, 'Expected a proxy IP address'))
        .max(32)
        .default(['127.0.0.1', '::1'])
    })
    .prefault({}),
  persistentMountLimits: z.array(z.strictObject({
    directory: z.string().min(1), maxBytes: z.number().int().positive(), maxInodes: z.number().int().positive()
  })).max(16).default([]),
  logging: z
    .strictObject({ level: z.enum(['silent', 'error', 'warn', 'info', 'debug']).default('info') })
    .prefault({}),
  monitor: z
    .strictObject({ capacity: z.number().int().min(10).max(10000).default(300) })
    .prefault({}),
  /** Ordered startup profiles. Changes require restart; live publication has
   * its own fenced owner lifecycle and artifact verification. */
  composition: z
    .strictObject({
      api: z.array(compositionPatchSchema).max(128).default([]),
      worker: z.array(compositionPatchSchema).max(128).default([]),
      office: z.array(compositionPatchSchema).max(128).default([])
    })
    .prefault({}),
  runtime: z
    .strictObject({
      context: agentContextSettingsSchema.prefault({}),
      authority: z.string().min(1).max(200).default('keeco-local'),
      workerId: z.string().min(1).max(200).default('gateway-local'),
      /** Trial runs use one API process for management and execution. */
      deploymentMode: z.enum(['standard', 'single-process-trial']).default('standard'),
      leaseTtlMs: z.number().int().min(1_000).max(3_600_000).default(120_000),
      /**
       * O05 bounded dispatch concurrency: how many claimed attempts one
       * process executes at once. The lease is the cross-process fence; this
       * is the per-process capacity knob.
       */
      maxConcurrentAttempts: z.number().int().min(1).max(256).default(4),
      /**
       * T8 debug reserved capacity: session-debug attempts one process
       * executes at once, in addition to reserved normal capacity. null uses
       * the safe default of one debug slot; full debug slots make the
       * dispatcher skip queued debug runs without failing them.
       */
      maxConcurrentDebugAttempts: z
        .number()
        .int()
        .min(1)
        .max(256)
        .nullish()
        .transform((value) => value ?? 1),
      /**
       * T8 调试配额: live session-debug runs ONE USER may hold per scope.
       * A fresh debug admission past the cap is refused with a friendly
       * 调试并发已达上限 message; settled turns free their slot immediately.
       * null uses the safe default of two concurrent debug runs.
       */
      maxConcurrentDebugRuns: z
        .number()
        .int()
        .min(1)
        .max(64)
        .nullish()
        .transform((value) => value ?? 2),
      /**
       * O05 lease renewal cadence for in-flight attempts; null derives
       * leaseTtlMs/3 (floor 500ms) so two renewals always land before expiry.
       */
      leaseRenewIntervalMs: z.number().int().min(100).max(600_000).nullable().default(null),
      /** Local-trusted scope until real authentication arrives with S2. */
      tenantId: z.string().min(1).max(128).default('local'),
      workspaceId: z.string().min(1).max(128).default('default')
    })
    .prefault({}),
  /** Redis infrastructure for throttles/limits (P08); null = disabled.
   *  Consumers: login security and gateway quotas. Sessions, queues and
   *  business authority stay in PostgreSQL — never in Redis. */
  redis: z
    .strictObject({
      /** host:port (IPv6 in brackets, e.g. "[::1]:6379"). */
      address: z.string().trim().min(1),
      password: z.string().default(''),
      database: z.number().int().min(0).default(0),
      tls: z.boolean().default(false),
      connectTimeoutMs: z.number().int().min(100).max(60_000).default(5_000),
      /** Every key lives under `<keyPrefix>:<tenant>:…`; never points at an
       *  instance shared with another system unprefixed. */
      keyPrefix: z
        .string()
        .regex(/^[a-z][a-z0-9-]{0,31}$/)
        .default('keeco')
    })
    .nullable()
    .default(null),
  database: z
    .strictObject({
      connectionString: z
        .string()
        .url()
        .refine((v) => /^postgres(ql)?:\/\//.test(v)),
      /** PostgreSQL schema holding every table we manage. Keeps KeeCo
       *  isolated when the database is shared with an existing system. */
      schema: z
        .string()
        .regex(/^[a-z_][a-z0-9_]{0,62}$/)
        .default('keeco'),
      maxConnections: z.number().int().min(1).max(50).default(5)
    })
    .nullable()
    .default(null),
  /** Tool execution outside the gateway process; null = disabled. A bare
   *  child process is a process boundary, NOT a sandbox: only tools marked
   *  trust: 'trusted' run in it. Untrusted tools require isolation: 'os'
   *  (macOS Seatbelt today) and are refused elsewhere. */
  sandbox: z
    .strictObject({
      /** Absolute paths: tools are loaded from disk, never from the network. */
      tools: z
        .array(
          z.strictObject({
            id: z.string().min(1).max(200),
            entry: z.string().min(1).max(1024),
            description: z.string().max(2000).optional(),
            timeoutMs: z.number().int().min(500).max(600_000).optional(),
            /** Registered capability version; dispatches at another version fail. */
            version: z
              .string()
              .regex(/^[0-9]+\.[0-9]+\.[0-9]+$/)
              .max(40)
              .default('1.0.0'),
            /** 'untrusted' (default) needs OS isolation; 'trusted' is for
             *  first-party code the operator vouches for. */
            trust: z.enum(['trusted', 'untrusted']).default('untrusted')
          })
        )
        .min(1),
      timeoutMs: z.number().int().min(500).max(600_000).default(30_000),
      /** 'process' runs only trusted-marked tools; 'os' additionally sandboxes
       *  untrusted tools on platforms with a verified adapter (macOS). */
      isolation: z.enum(['process', 'os']).default('process'),
      readyTimeoutMs: z.number().int().min(500).max(60_000).default(10_000),
      maxOutputBytes: z.number().int().positive().optional(),
      /** Extra read-denied paths under OS isolation (config dir, key stores);
       *  container/database socket defaults always apply. Trailing * = prefix. */
      denyReadPaths: z.array(z.string().min(1).max(1_024)).max(64).default([])
    })
    .nullable()
    .default(null),
  /** Remote OpenSandbox Docker service. Credentials are operator-only; never
   * supplied by the agent or exposed to the browser. Mutually exclusive with sandbox. */
  opensandbox: z
    .strictObject({
      domain: z.string().trim().min(1).max(1024),
      apiKey: z.string().min(32).max(4096),
      protocol: z.enum(['http', 'https']).default('http'),
      image: z.string().trim().min(1).max(512),
      timeoutSeconds: z.number().int().min(60).max(3600).default(900),
      commandTimeoutMs: z.number().int().min(1000).max(120_000).default(30_000),
      readyTimeoutSeconds: z.number().int().min(5).max(120).default(60),
      maxOutputBytes: z.number().int().min(1024).max(262_144).default(65_536),
      maxSandboxes: z.number().int().min(1).max(100).default(8)
    })
    .nullable()
    .default(null),
  /** Artifact byte storage (P13); null = disabled. Requires the database for
   *  metadata; bytes stream behind the BlobStore port to exactly one backend:
   *  a confined local directory, or S3-compatible object storage (RustFS /
   *  Alibaba Cloud OSS) — attachments, office renders and every future
   *  consumer of the artifact plane follow the same choice. */
  artifacts: z
    .strictObject({
      limits: z
        .strictObject({
          maxObjectBytes: z
            .number()
            .int()
            .positive()
            .max(128 * 1024 * 1024)
            .default(128 * 1024 * 1024),
          maxStoredBytes: z
            .number()
            .int()
            .positive()
            .safe()
            .default(100 * 1024 ** 3),
          maxOwnerStoredBytes: z
            .number()
            .int()
            .positive()
            .safe()
            .default(10 * 1024 ** 3),
          maxUploads: z.number().int().min(1).max(128).default(32),
          maxOwnerUploads: z.number().int().min(1).max(32).default(4)
        })
        .prefault({}),
      /** Local root for harness packages; also stores blobs when s3 is absent. */
      directory: z.string().trim().min(1).max(1024).nullable().default(null),
      /** S3-compatible blob backend; takes precedence for all artifact bytes.
       *  partSizeBytes floors at 5 MiB, the provider minimum for non-final
       *  multipart parts. */
      s3: s3Connection('artifacts')
        .extend({
          partSizeBytes: z.number().int().min(5_242_880).max(67_108_864).default(8_388_608)
        })
        .nullable()
        .default(null)
    })
    .refine((value) => value.directory !== null || value.s3 !== null, {
      message: 'artifacts.directory or artifacts.s3 is required'
    })
    .nullable()
    .default(null),
  /** Personal-project execution workspaces (Phase 3): a LOCAL directory where
   *  project file trees materialize so controlled processes and Git can run
   *  against them. This is an explicit operator opt-in — artifacts storage may
   *  be S3-backed, so workspaces deliberately have their own key. null or
   *  absent = the project process/git tools fail closed (project.workspaces
   *  answers "not configured") while database file tools keep working. */
  projects: z
    .strictObject({
      /** Absolute or cwd-relative root; each project materializes under
       *  <workspacesDirectory>/<tenantId>/<projectId>/. */
      workspacesDirectory: z.string().trim().min(1).max(1024),
      /** Preinstalled container image; execution never falls back to host processes. */
      sandboxImage: z.string().trim().min(1).max(512).default('keeco-project-runtime:local'),
      /** Per-command wall-clock ceiling for project.process.run. */
      commandTimeoutMs: z.number().int().min(1_000).max(600_000).default(180_000),
      /** Captured stdout/stderr per stream before honest head+tail truncation. */
      commandOutputBytes: z.number().int().min(4_096).max(1_048_576).default(65_536)
    })
    .nullable()
    .default(null),
  /** Installed-MCP serving (P25d, round-22 wiring): the standard package keys
   *  this process exposes to the model as plugin.<key> capabilities through
   *  the installed-MCP owner. Outbound MCP is operator-approved, so the served
   *  set is an operator declaration, never a package claim — every tool still
   *  requires a per-tenant approval row and per-call authorization. null or
   *  empty = no MCP executor registers and plugin.<key> capabilities stay
   *  undeclared (the binding authority refuses them, fail-closed). */
  mcp: z
    .strictObject({
      servedPackages: z.array(z.string().trim().min(1).max(200)).max(64).default([]),
      /** Operator-approved stdio executables (B06/V89): a stdio MCP
       *  component's declared executableId must name one of these entries —
       *  the composition root spawns NOTHING else. Same trust posture as
       *  sandbox tools: an absolute entry path the operator vouches for,
       *  loaded from disk, never from the network or the package graph. */
      executables: z
        .array(
          z.strictObject({
            id: z.string().trim().min(1).max(200),
            entry: z.string().min(1).max(1024),
            args: z.array(z.string().min(1).max(1024)).max(64).default([])
          })
        )
        .max(64)
        .default([])
    })
    .nullable()
    .default(null),
  /** Skill Hub source adapters (community / linkee.ac.cn): read-side
   *  origins, timeouts and download caps only. API keys never live in YAML —
   *  they are sealed in the credential store and resolve through the
   *  credential port at request time. null or an empty source list = the hub
   *  routes answer "source not configured" instead of pretending an empty
   *  catalog is a live one. */
  modelHub: z
    .strictObject({
      origin: z
        .string()
        .url()
        .refine((value) => /^https?:\/\//.test(value)),
      publicUrl: z
        .string()
        .url()
        .refine((value) => /^https?:\/\//.test(value)),
      cacheFile: z.string().min(1),
      timeoutMs: z.number().int().min(100).max(30_000).default(3_000),
      freshMs: z.number().int().min(1000).max(3_600_000).default(60_000),
      maxStaleMs: z.number().int().min(60_000).max(604_800_000).default(86_400_000)
    })
    .nullable()
    .default(null),
  skillHub: z
    .strictObject({
      sources: z
        .array(
          z.strictObject({
            key: z
              .string()
              .trim()
              .regex(/^[a-z][a-z0-9-]{0,23}$/),
            origin: z.string().trim().url().max(2048),
            timeoutMs: z.number().int().min(1_000).max(120_000).default(15_000),
            searchRows: z.number().int().min(1).max(1_000).default(24),
            searchCacheMs: z.number().int().min(0).max(3_600_000).default(300_000),
            detailCacheMs: z.number().int().min(0).max(3_600_000).default(60_000),
            maxPackageBytes: z.number().int().min(1_024).max(16_777_216).default(16_777_216)
          })
        )
        .max(16)
        .default([])
    })
    .nullable()
    .default(null),
  /**
   * ACP stdio serving and OS-isolated peer spawning (P25c / P07-L).
   * null = CLI `acp serve`/`acp connect` refuse (the surface is operator-
   * declared, never implied by a local process). Isolation terms are
   * validated here so bootstrap can call `createOsIsolatedAgentHost`
   * without catching and downgrading: memoryBytes is not a field (macOS
   * cannot prove RLIMIT_AS); `open` network is not a field; credential
   * names are an allowlist whose values live in gitignored YAML.
   */
  acp: z
    .strictObject({
      serve: z
        .strictObject({
          /** Published agent identity reported on initialize. */
          agentInfo: z
            .strictObject({
              name: z.string().min(1).max(200).default('keeco'),
              title: z.string().min(1).max(200).optional(),
              version: z.string().min(1).max(40).default('0.1.0')
            })
            .prefault({}),
          /** Run-declared agent key (idempotency / publication pin). */
          agentKey: z.string().min(1).max(200).default('keeco-local'),
          /** Tools submitted with every ACP turn; empty = model-only. */
          tools: z.array(z.string().min(1).max(120)).max(64).default([]),
          /**
           * Operator-declared acting subject. A stdio process is not a
           * principal; this block is the host admission the CLI mints from.
           */
          subject: z.strictObject({
            kind: z.enum(['user', 'service']),
            id: z.string().min(1).max(200)
          }),
          admissionTtlMs: z.number().int().min(1_000).max(3_600_000).default(60_000)
        })
        .optional(),
      /**
       * Factory config for `createOsIsolatedAgentHost`. Required to spawn
       * untrusted ACP peers. Composition fails on unsupported platforms
       * rather than silently running without isolation.
       */
      isolation: z
        .strictObject({
          workspaceRoot: z
            .string()
            .min(1)
            .max(1024)
            .refine((value) => isAbsolute(value), 'acp.isolation.workspaceRoot must be absolute'),
          extraReadRoots: z
            .array(
              z
                .string()
                .min(1)
                .max(1024)
                .refine(
                  (value) => isAbsolute(value),
                  'acp.isolation.extraReadRoots must be absolute'
                )
            )
            .max(16)
            .default([]),
          extraWriteRoots: z
            .array(
              z
                .string()
                .min(1)
                .max(1024)
                .refine(
                  (value) => isAbsolute(value),
                  'acp.isolation.extraWriteRoots must be absolute'
                )
            )
            .max(16)
            .default([]),
          /** Deny-all, or an exact egress allowlist (no wildcards, no `open`). */
          network: z
            .union([
              z.literal('none'),
              z.strictObject({
                egress: z
                  .array(
                    z.strictObject({
                      host: z.string().min(1).max(253),
                      port: port,
                      protocol: z.enum(['http', 'https'])
                    })
                  )
                  .min(1)
                  .max(64)
              })
            ])
            .default('none'),
          /** Names the injector may be asked for; values never appear here. */
          credentialRefs: z
            .array(z.string().regex(/^[A-Z_][A-Z0-9_]{0,127}$/))
            .max(32)
            .default([]),
          /**
           * Named credential values for the isolated child. Keys must be a
           * subset of credentialRefs. Belongs in gitignored local YAML only.
           */
          credentials: z
            .record(z.string().regex(/^[A-Z_][A-Z0-9_]{0,127}$/), z.string())
            .default({}),
          /** Registry env keys a peer may pass (e.g. NODE_USE_ENV_PROXY). */
          allowedEnvKeys: z.array(z.string().min(1).max(128)).max(32).default([]),
          denyReadPaths: z.array(z.string().min(1).max(1024)).max(64).default([]),
          /**
           * OS-enforced limits. memoryBytes is intentionally absent: macOS
           * cannot prove it and requesting it is refused at the host.
           */
          limits: z
            .strictObject({
              cpuSeconds: z.number().int().min(1).max(86_400).optional(),
              wallClockMs: z.number().int().min(100).max(3_600_000).optional(),
              maxProcesses: z.literal(1).optional()
            })
            .default({})
        })
        .refine((value) => {
          const declared = new Set(value.credentialRefs);
          const supplied = Object.keys(value.credentials);
          return (
            supplied.every((name) => declared.has(name)) &&
            value.credentialRefs.every((name) => {
              const secret = value.credentials[name];
              return typeof secret === 'string' && secret.length > 0;
            })
          );
        }, 'acp.isolation.credentials must supply a non-empty value for every credentialRef and no extras')
        .nullable()
        .default(null),
      /** Approved external ACP agents the client role may spawn. */
      peers: z
        .array(
          z.strictObject({
            peerId: z.string().min(1).max(200),
            name: z.string().min(1).max(200),
            command: z
              .string()
              .min(1)
              .max(1024)
              .refine((value) => isAbsolute(value), 'acp.peers.command must be an absolute path'),
            args: z.array(z.string().max(1024)).max(64).default([]),
            cwd: z
              .string()
              .min(1)
              .max(1024)
              .refine((value) => isAbsolute(value), 'acp.peers.cwd must be absolute')
              .optional(),
            env: z.record(z.string().min(1).max(128), z.string()).default({}),
            trust: z.enum(['first-party', 'untrusted']).default('untrusted')
          })
        )
        .max(32)
        .default([])
    })
    .nullable()
    .default(null),
  /** Document Host callback surface (P14): short-lived bearer tokens sealing
   *  one tool invocation for out-of-process editing plugins. Requires the
   *  database (document authority) and the artifact plane (attachment bytes);
   *  null = the /host/v1 surface stays unmounted. */
  document: z
    .strictObject({
      /** HMAC key for host tokens: standard base64 of ≥16 bytes. Operator
       *  secret; belongs in gitignored local YAML only. */
      hostTokenKey: z.base64().refine((value) => Buffer.from(value, 'base64').length >= 16, {
        message: 'document.hostTokenKey must decode to at least 16 bytes'
      }),
      /** Legacy bound: 0 < ttl ≤ 120s. */
      hostTokenTtlMs: z.number().int().min(1000).max(120_000).default(60_000)
    })
    .nullable()
    .default(null),
  /** Channel callback surface (P15): provider webhooks and the channel Host
   *  callback at /host/v1/channels. hostTokenKey seals the short-lived bearer
   *  capability for installed channel accounts; null = the Host callback
   *  surface stays unmounted (provider webhooks still answer 404
   *  channel_not_registered until a channel plugin registers an adapter). */
  channels: z
    .strictObject({
      /** HMAC key for channel host tokens: standard base64 of ≥16 bytes.
       *  Operator secret; belongs in gitignored local YAML only. */
      hostTokenKey: z.base64().refine((value) => Buffer.from(value, 'base64').length >= 16, {
        message: 'channels.hostTokenKey must decode to at least 16 bytes'
      }),
      /** Legacy bound: 0 < ttl ≤ 120s. */
      hostTokenTtlMs: z.number().int().min(1000).max(120_000).default(60_000),
      /** Legacy Messaging.StatusNoticeEnabled default true. */
      statusNoticeEnabled: z.boolean().default(true),
      /** Legacy RateLimit.ChannelInboundLimit/Window: 60 per minute. */
      inboundRateLimit: z.number().int().min(1).max(100_000).default(60),
      inboundRateWindowMs: z.number().int().min(1000).max(3_600_000).default(60_000)
    })
    .nullable()
    .default(null),
  /** Knowledge-base retrieval engine (P16). null = the knowledge surface is
   *  degraded: every engine-dependent call answers knowledge_engine_unavailable
   *  while repository reads keep working. 'embedded' indexes into PostgreSQL;
   *  'ragflow' delegates to an external RAGFlow deployment; 'fake' is a
   *  deterministic in-memory engine for local flow testing. */
  knowledge: z
    .strictObject({
      engine: z.enum(['embedded', 'ragflow', 'fake']).default('embedded'),
      /** RAGFlow connection settings; required when engine is 'ragflow'. The
       *  API key is infrastructure configuration and belongs in gitignored
       *  local YAML only. */
      ragflow: z
        .strictObject({
          baseUrl: z
            .string()
            .url()
            .refine((v) => /^https?:\/\//.test(v)),
          apiKey: z.string().default(''),
          timeoutMs: z.number().int().min(1_000).max(120_000).default(30_000)
        })
        .nullable()
        .default(null)
    })
    .refine((value) => value.engine !== 'ragflow' || value.ragflow !== null, {
      message: 'knowledge.ragflow is required when knowledge.engine is ragflow'
    })
    .nullable()
    .default(null),
  /** Platform-level authorization posture for governed workflow capability
   *  nodes (legacy UCP/DAP enforcement mode). Process-level, not persisted;
   *  operators may flip it at runtime via POST /api/v1/workflows/authorization-mode. */
  workflowRuntime: z
    .strictObject({
      authorizationMode: z.enum(['observe', 'enforce']).default('observe')
    })
    .prefault({}),
  /** Session-cookie identity (S2). Requires the database; users and sessions
   *  live in PostgreSQL, never in YAML. */
  identity: z
    .strictObject({
      /** Explicit deployment posture; never inferred from a failed login. */
      mode: z.enum(['managed', 'local-default']).default('managed'),
      localOrigin: z.url().optional(),
      cookieName: z
        .string()
        .regex(/^[A-Za-z0-9_-]{1,64}$/)
        .default('keeco_session'),
      /** Set true behind TLS termination; local http development keeps false. */
      cookieSecure: z.boolean().default(false),
      sessionTtlMs: z.number().int().min(60_000).max(2_592_000_000).default(28_800_000),
      rememberMeTtlMs: z.number().int().min(3_600_000).max(31_536_000_000).default(2_592_000_000),
      maxLoginAttempts: z.number().int().min(3).max(20).default(5),
      lockoutMs: z.number().int().min(60_000).max(86_400_000).default(900_000),
      /** Legacy deployment's password pepper for read-only verification of
       *  pre-migration peppered-SHA256 hashes (docs/migration/data-mapping.md).
       *  Set only for the transition window; accounts upgrade to PBKDF2 on
       *  first successful login. Never logged. */
      legacyPasswordPepper: z.string().min(1).optional(),
      /** L2 tenant custom roles (legacy 0279 template system) — expert mode,
       *  DEFAULT OFF (RBAC target design §3/阶段 2). When disabled, tenant
       *  custom-role define/assign refuse with custom_roles_disabled. */
      customRoles: z
        .strictObject({
          enabled: z.boolean().default(false)
        })
        .prefault({})
    })
    .prefault({}),
  /** Compatibility verifier for existing application/Coding keys. Never exported to clients. */
  gateway: z
    .strictObject({
      legacyKeyPepper: z
        .string()
        .refine((value) => Buffer.byteLength(value, 'utf8') >= 32, {
          message: 'Legacy gateway key pepper must contain at least 32 bytes'
        })
        .optional()
    })
    .prefault({}),
  /** Provider-credential sealing for the database model catalog (P03).
   *  null disables the catalog surface and database model resolution.
   *  The master key seals provider credentials at rest (AES-256-GCM, legacy
   *  Go format compatible). Production obtains keys from an OS-managed
   *  credential through the startup-only credentialsFile reference. */
  secrets: z
    .strictObject({
      /** Standard base64 of exactly 32 bytes (generateMasterKey()). Required
       *  unless allowDevFallback is explicitly enabled. */
      masterKey: z.base64().length(44).optional(),
      /** Retired master keys kept decryptable inside a rotation window. */
      previousMasterKeys: z.array(z.base64().length(44)).default([]),
      /** Legacy fixed-seed development key. Local development only — never
       *  enable against real data; real deployments set masterKey. */
      allowDevFallback: z.boolean().default(false)
    })
    .refine((value) => value.masterKey !== undefined || value.allowDevFallback, {
      message: 'secrets.masterKey is required unless allowDevFallback is enabled'
    })
    .nullable()
    .default(null),
  /** Trace rolling storage (追踪板块). Hot rows live in PostgreSQL for
   *  hotRetentionDays; the archiver moves older traces as gzipped JSON to
   *  S3-compatible object storage (RustFS or Alibaba Cloud OSS) and the
   *  query path falls back there. archive: null keeps everything in
   *  PostgreSQL (archiving disabled). Credentials are infrastructure
   *  configuration and belong in gitignored local YAML only; never logged. */
  traces: z
    .strictObject({
      /** Days a completed trace stays in the hot table before archival. */
      hotRetentionDays: z.number().int().min(1).max(180).default(7),
      /** Minutes between rolling archive passes inside the API process. */
      archiveIntervalMinutes: z.number().int().min(5).max(1_440).default(60),
      archive: s3Connection('traces').nullable().default(null)
    })
    .prefault({}),
  /** Web-tool transport: standard proxy routing; DNS overrides apply only to direct requests. */
  websearch: z
    .strictObject({
      defaultProvider: z.enum(['duckduckgo', 'bing']).default('duckduckgo'),
      proxyMode: z.enum(['auto', 'direct', 'proxy']).default('auto'),
      proxyUrl: z
        .string()
        .url()
        .refine((value) => {
          const url = URL.parse(value);
          return (
            !!url &&
            ['http:', 'https:'].includes(url.protocol) &&
            !url.hash &&
            !url.search &&
            (url.pathname === '/' || url.pathname === '')
          );
        }, 'Expected an HTTP(S) proxy origin')
        .optional(),
      noProxy: z.string().default(''),
      dnsServers: z
        .array(z.union([z.ipv4(), z.ipv6()]))
        .max(8)
        .default([])
    })
    .superRefine((value, ctx) => {
      if (value.proxyMode === 'proxy' && !value.proxyUrl)
        ctx.addIssue({
          code: 'custom',
          path: ['proxyUrl'],
          message: 'proxy mode requires proxyUrl'
        });
      if (value.proxyMode === 'direct' && value.proxyUrl)
        ctx.addIssue({
          code: 'custom',
          path: ['proxyUrl'],
          message: 'direct mode must omit proxyUrl'
        });
    })
    .prefault({}),
  /** Development conveniences; never set in production deployments. */
  dev: z
    .strictObject({
      /** Single-port development: proxy the client dev server through the
       * gateway. Non-service paths (and WebSocket upgrades) forward to this
       * upstream instead of the built client bundle. */
      ui: z
        .strictObject({
          upstream: z
            .string()
            .refine(
              (v) => /^http:\/\/[^\s]+$/.test(v) && !v.endsWith('/'),
              'dev.ui.upstream must be an http:// URL without a trailing slash'
            )
        })
        .nullable()
        .default(null)
    })
    .prefault({}),
  /** Development-only model override for catalog-less environments. The
   *  production model authority is the database catalog (model-gateway);
   *  when a database and secrets are configured this block is ignored. */
  models: z
    .strictObject({
      default: z.strictObject({
        /** Legacy gateway protocol identifiers, so old provider records transfer. */
        protocol: z.enum(['openai.chat', 'anthropic.messages']),
        baseUrl: z
          .string()
          .url()
          .refine((v) => /^https?:\/\//.test(v)),
        model: z.string().min(1).max(200),
        apiKey: z.string().min(1),
        timeoutMs: z.number().int().min(1_000).max(600_000).default(120_000),
        maxTokens: z.number().int().positive().optional()
      })
    })
    .nullable()
    .default(null)
});
export type AppConfig = z.infer<typeof configSchema>;
export type DatabaseConfig = NonNullable<AppConfig['database']>;

export function configPath(args: string[]): string {
  const flag = args.indexOf('--config');
  if (flag >= 0 && (!args[flag + 1] || args[flag + 1]?.startsWith('--'))) {
    throw new Error('--config requires a YAML file path');
  }
  return resolve(flag >= 0 ? args[flag + 1]! : 'config/local.yaml');
}

export async function loadConfig(filename: string): Promise<AppConfig> {
  let content: string;
  try {
    content = await readFile(filename, 'utf8');
  } catch {
    throw new Error('Configuration unavailable. Run npm run setup or supply --config <file>.');
  }
  let data: unknown;
  try {
    data = parse(content, { maxAliasCount: 20 });
  } catch {
    throw new Error('Invalid YAML configuration. Check syntax; values are not logged.');
  }
  // Only the trusted operator's config can name this file. Production uses
  // systemd LoadCredentialEncrypted and a read-only credential mount; key
  // bytes never belong to the release YAML or source snapshot.
  if (data && typeof data === 'object' && !Array.isArray(data) && 'credentialsFile' in data) {
    const raw = data as Record<string, unknown>;
    const filename = raw.credentialsFile;
    if (typeof filename !== 'string' || !isAbsolute(filename))
      throw new Error('Invalid configuration fields: credentialsFile');
    try {
      const info = await stat(filename);
      if (!info.isFile() || info.size > 16384 || (info.mode & 0o077) !== 0)
        throw new Error('permissions');
      const credentials = z
        .strictObject({
          masterKey: z.base64().length(44),
          previousMasterKeys: z.array(z.base64().length(44)).default([]),
          legacyKeyPepper: z.string().min(32).optional(),
          legacyPasswordPepper: z.string().min(1).optional()
        })
        .parse(JSON.parse(await readFile(filename, 'utf8')));
      const existing = raw.secrets as Record<string, unknown> | null | undefined;
      const gateway = raw.gateway as Record<string, unknown> | undefined;
      const identity = raw.identity as Record<string, unknown> | undefined;
      if (existing?.masterKey || gateway?.legacyKeyPepper || identity?.legacyPasswordPepper)
        throw new Error('ambiguous key sources');
      raw.secrets = {
        ...existing,
        masterKey: credentials.masterKey,
        previousMasterKeys: credentials.previousMasterKeys,
        allowDevFallback: false
      };
      raw.gateway = {
        ...gateway,
        ...(credentials.legacyKeyPepper ? { legacyKeyPepper: credentials.legacyKeyPepper } : {})
      };
      raw.identity = {
        ...identity,
        ...(credentials.legacyPasswordPepper
          ? { legacyPasswordPepper: credentials.legacyPasswordPepper }
          : {})
      };
      delete raw.credentialsFile;
    } catch {
      throw new Error('Runtime credentials unavailable or invalid; values are not logged.');
    }
  }
  const result = configSchema.safeParse(data);
  if (!result.success) {
    const fields = result.error.issues.map((i) => i.path.join('.') || 'root').join(', ');
    throw new Error(`Invalid configuration fields: ${fields}`);
  }
  return new PlatformPluginConfiguration(
    result.data.pluginConfigurationFile ?? `${filename}.plugins.enc`,
    result.data
  ).load();
}

export function apiOrigin(config: AppConfig): string {
  const hostname = config.server.host === '0.0.0.0' ? '127.0.0.1' : config.server.host;
  return `http://${hostname === '::1' ? '[::1]' : hostname}:${config.server.port}`;
}
