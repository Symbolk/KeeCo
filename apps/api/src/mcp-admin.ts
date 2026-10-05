import { newEntityId } from '@keeco/ids';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { StandardPluginError } from '@keeco/plugin-platform';
import {
  McpBoundaryError,
  type InstalledMcpApprovalView,
  type InstalledMcpOwner,
  type InstalledMcpPrincipal,
  type InstalledMcpStore,
  type Json,
  type McpInputDecisionPort,
  type McpRuntimeCapabilityStatement
} from '@keeco/protocol-mcp';

/**
 * Installed-MCP management surface (P25d, round 25). Operator approval and
 * revocation of outbound MCP connections, plus the human decision port for
 * peer elicitation. There is NO legacy contract for these paths (the old
 * system never exposed MCP administration); the shape follows the existing
 * API conventions — fail() envelope, session guard via PROTECTED_API_PREFIXES,
 * per-request directory permission judgment (mcp.approve).
 *
 * The owner service owns all semantics (endpoint/tool/credential validation,
 * optimistic concurrency, secret sealing); this file validates request shape,
 * derives the principal from the session (never the body), and maps errors.
 * sealedHeaders never leave the service layer: listing strips them again here
 * so a future service change cannot leak ciphertext through this surface.
 */

export interface McpAdminActor {
  readonly tenantId: string;
  readonly userId: string;
}

export interface PendingMcpInputRequest {
  readonly requestId: string;
  readonly tenantId: string;
  readonly workspaceId: string;
  readonly connectionId: string;
  readonly intentId: string;
  readonly round: number;
  readonly request: Json;
  readonly createdAt: string;
}

interface ParkedDecision {
  readonly view: PendingMcpInputRequest;
  readonly nonce: string;
  readonly resolve: (decision: {
    nonce: string;
    action: 'accept' | 'decline' | 'cancel';
    content?: Json;
  }) => void;
}

/**
 * Production elicitation decision port: a peer asking for input parks one
 * bounded pending entry until an authorized operator settles it over HTTP.
 * Fail-closed in every direction — a full queue declines without parking, an
 * aborted call drops its entry, close() cancels everything still waiting.
 */
export class McpInputDecisionRegistry implements McpInputDecisionPort {
  private readonly pending = new Map<string, ParkedDecision>();
  constructor(private readonly maxPending = 64) {}
  decide(
    input: Parameters<McpInputDecisionPort['decide']>[0]
  ): ReturnType<McpInputDecisionPort['decide']> {
    if (input.signal.aborted || this.pending.size >= this.maxPending)
      return Promise.resolve({ nonce: input.nonce, action: 'decline' });
    const requestId = newEntityId();
    return new Promise((resolve) => {
      const parked: ParkedDecision = {
        view: {
          requestId,
          tenantId: input.invocation.principal.tenantId,
          workspaceId: input.invocation.principal.workspaceId,
          connectionId: input.connectionId,
          intentId: input.intentId,
          round: input.round,
          request: input.request,
          createdAt: new Date().toISOString()
        },
        nonce: input.nonce,
        resolve
      };
      this.pending.set(requestId, parked);
      input.signal.addEventListener(
        'abort',
        () => {
          if (this.pending.delete(requestId)) resolve({ nonce: input.nonce, action: 'cancel' });
        },
        { once: true }
      );
    });
  }
  list(tenantId: string, workspaceId: string): PendingMcpInputRequest[] {
    return [...this.pending.values()]
      .map((parked) => parked.view)
      .filter((view) => view.tenantId === tenantId && view.workspaceId === workspaceId);
  }
  settle(
    requestId: string,
    tenantId: string,
    workspaceId: string,
    action: 'accept' | 'decline' | 'cancel',
    content: Json | undefined
  ): boolean {
    const parked = this.pending.get(requestId);
    if (!parked) return false;
    if (parked.view.tenantId !== tenantId || parked.view.workspaceId !== workspaceId) return false;
    this.pending.delete(requestId);
    // The runtime rejects a mismatched nonce (stale_input_decision); the nonce
    // never leaves the server, so an HTTP client cannot forge one.
    parked.resolve({
      nonce: parked.nonce,
      action,
      ...(action === 'accept' && content !== undefined ? { content } : {})
    });
    return true;
  }
  /** Shutdown: cancel everything still parked so no caller hangs past close. */
  close(): void {
    for (const parked of this.pending.values())
      parked.resolve({ nonce: parked.nonce, action: 'cancel' });
    this.pending.clear();
  }
}

export interface McpAdminRouteOptions {
  readonly owner: Pick<InstalledMcpOwner, 'approve' | 'revokeApproval'>;
  readonly store: InstalledMcpStore;
  readonly decisions: McpInputDecisionRegistry;
  /** Deployment workspace fact (config.runtime.workspaceId), the approval scope dimension. */
  readonly workspaceId: string;
  readonly resolveActor: (request: FastifyRequest) => McpAdminActor | Promise<McpAdminActor>;
  /** Directory-backed per-request judgment; false when the plane is absent. */
  readonly hasPermission: (actor: McpAdminActor, permission: 'mcp.approve') => Promise<boolean>;
  /**
   * R08.6: the structured capability statement derived from the runtime's
   * actual implemented operations — the public entry returns this instead
   * of a bare support constant.
   */
  readonly capabilities: () => McpRuntimeCapabilityStatement;
}

function fail(
  reply: FastifyReply,
  request: FastifyRequest,
  status: number,
  code: string,
  message: string
): FastifyReply {
  return reply.code(status).send({ error: { code, message, requestId: request.id } });
}

const MCP_ERROR_STATUS: Record<string, number> = {
  not_authorized: 403,
  authority_unavailable: 503,
  approval_conflict: 409,
  approval_missing: 404,
  installation_changed: 409,
  component_missing: 404,
  endpoint_not_approved: 422,
  invalid_tool_approval: 400,
  credential_header_forbidden: 400,
  unsupported_profile: 400,
  stdio_host_missing: 503,
  executable_not_approved: 422,
  spawn_failed: 503
};

function sendServiceError(error: unknown, request: FastifyRequest, reply: FastifyReply): boolean {
  if (error instanceof McpBoundaryError) {
    fail(reply, request, MCP_ERROR_STATUS[error.code] ?? 400, error.code, 'MCP operation refused');
    return true;
  }
  if (error instanceof StandardPluginError) {
    if (error.code === 'not_found')
      fail(reply, request, 404, 'mcp_installation_missing', 'Installation not found');
    else if (error.code === 'unauthorized')
      fail(reply, request, 403, 'not_authorized', 'Current actor is not authorized');
    else fail(reply, request, 400, 'mcp_platform_error', 'Platform operation failed');
    return true;
  }
  return false;
}

const approveSchema = z.strictObject({
  installationId: z.string().min(1).max(200),
  componentId: z.string().min(1).max(200),
  packageDigest: z.string().min(1).max(200),
  /** Current approval revision (null when none exists); mismatch is a conflict. */
  expectedRevision: z.number().int().min(0).nullable(),
  /** HTTP approvals pin the endpoint; a stdio approval sends '' (B06/V89). */
  url: z.string().max(2048),
  addresses: z.array(z.string().min(1).max(200)).max(16),
  allowPrivateNetwork: z.boolean(),
  profile: z.enum(['2026-07-28', '2025-11-25']).optional(),
  tools: z.array(z.string().min(1).max(500)).min(1).max(256),
  headers: z.record(z.string().min(1).max(200), z.string().min(1).max(8192)),
  /** stdio only: the child's ENTIRE sealed environment; never combined with headers. */
  environment: z
    .record(z.string().regex(/^[A-Za-z_][A-Za-z0-9_]{0,255}$/), z.string().min(1).max(8192))
    // zod 4 records have no `.max()`; bound the entry count with a refinement
    // (same rejection semantics: at most 64 environment entries).
    .refine(
      (entries) => Object.keys(entries).length <= 64,
      'environment may contain at most 64 entries'
    )
    .optional()
});

const revokeSchema = z.strictObject({
  installationId: z.string().min(1).max(200),
  componentId: z.string().min(1).max(200),
  packageDigest: z.string().min(1).max(200),
  expectedRevision: z.number().int().min(0)
});

const decideSchema = z.strictObject({
  requestId: z.string().min(1).max(200),
  action: z.enum(['accept', 'decline', 'cancel']),
  content: z.unknown().optional()
});

export function registerMcpAdminRoutes(app: FastifyInstance, options: McpAdminRouteOptions): void {
  const { owner, store, decisions, workspaceId, resolveActor, hasPermission, capabilities } =
    options;

  /** Session-derived approval-scope principal; the body never supplies identity. */
  const principalOf = (actor: McpAdminActor): InstalledMcpPrincipal => ({
    tenantId: actor.tenantId,
    workspaceId,
    subjectId: actor.userId,
    subjectKind: 'user',
    source: 'http-session'
  });

  const requireApproveScope = async (
    request: FastifyRequest,
    reply: FastifyReply
  ): Promise<McpAdminActor | null> => {
    const actor = await resolveActor(request);
    if (await hasPermission(actor, 'mcp.approve')) return actor;
    fail(reply, request, 403, 'mcp_unauthorized', 'MCP administration scope required');
    return null;
  };

  const handle = async <T>(
    request: FastifyRequest,
    reply: FastifyReply,
    fn: () => Promise<T>
  ): Promise<FastifyReply | T> => {
    try {
      return await fn();
    } catch (error) {
      if (sendServiceError(error, request, reply)) return reply;
      throw error;
    }
  };

  app.get('/api/v1/mcp/approvals', async (request, reply) => {
    const actor = await requireApproveScope(request, reply);
    if (!actor) return reply;
    const query = request.query as { installationId?: string; componentId?: string };
    // Tenant-scoped read through the store's own transaction (no-op mutation);
    // the read path takes no write and leaves every row untouched.
    const rows = await store.transact(actor.tenantId, (state) =>
      state.approvals
        .filter(
          (row) =>
            row.principal.workspaceId === workspaceId &&
            (query.installationId === undefined || row.installationId === query.installationId) &&
            (query.componentId === undefined || row.componentId === query.componentId)
        )
        .map((row): InstalledMcpApprovalView => {
          // Strip the ciphertext explicitly; void marks intent for lint.
          const { sealedHeaders, ...view } = row;
          void sealedHeaders;
          return view;
        })
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
    );
    return { data: rows };
  });

  app.post('/api/v1/mcp/approvals', async (request, reply) => {
    const actor = await requireApproveScope(request, reply);
    if (!actor) return reply;
    const parsed = approveSchema.safeParse(request.body);
    if (!parsed.success)
      return fail(reply, request, 400, 'mcp_invalid_request', 'Request body failed validation');
    return handle(request, reply, async () => {
      const view = await owner.approve({
        principal: principalOf(actor),
        installationId: parsed.data.installationId,
        componentId: parsed.data.componentId,
        packageDigest: parsed.data.packageDigest,
        expectedRevision: parsed.data.expectedRevision,
        url: parsed.data.url,
        addresses: parsed.data.addresses,
        allowPrivateNetwork: parsed.data.allowPrivateNetwork,
        ...(parsed.data.profile !== undefined ? { profile: parsed.data.profile } : {}),
        tools: parsed.data.tools,
        headers: parsed.data.headers,
        ...(parsed.data.environment !== undefined ? { environment: parsed.data.environment } : {})
      });
      return reply.code(201).send({ data: view });
    });
  });

  app.post('/api/v1/mcp/approvals/revoke', async (request, reply) => {
    const actor = await requireApproveScope(request, reply);
    if (!actor) return reply;
    const parsed = revokeSchema.safeParse(request.body);
    if (!parsed.success)
      return fail(reply, request, 400, 'mcp_invalid_request', 'Request body failed validation');
    return handle(request, reply, async () => {
      const view = await owner.revokeApproval({
        principal: principalOf(actor),
        installationId: parsed.data.installationId,
        componentId: parsed.data.componentId,
        packageDigest: parsed.data.packageDigest,
        expectedRevision: parsed.data.expectedRevision
      });
      return { data: view };
    });
  });

  app.get('/api/v1/mcp/capabilities', async (request, reply) => {
    const actor = await requireApproveScope(request, reply);
    if (!actor) return reply;
    // R08.6: structured support/refusal derived from the operations the MCP
    // runtime actually implements — a refusal states its reason here; it is
    // never reduced to a bare constant on this surface.
    return { data: capabilities() };
  });

  app.get('/api/v1/mcp/input-requests', async (request, reply) => {
    const actor = await requireApproveScope(request, reply);
    if (!actor) return reply;
    return { data: decisions.list(actor.tenantId, workspaceId) };
  });

  app.post('/api/v1/mcp/input-requests/decide', async (request, reply) => {
    const actor = await requireApproveScope(request, reply);
    if (!actor) return reply;
    const parsed = decideSchema.safeParse(request.body);
    if (!parsed.success)
      return fail(reply, request, 400, 'mcp_invalid_request', 'Request body failed validation');
    const settled = decisions.settle(
      parsed.data.requestId,
      actor.tenantId,
      workspaceId,
      parsed.data.action,
      parsed.data.content as Json | undefined
    );
    if (!settled)
      return fail(reply, request, 404, 'input_request_missing', 'Input request not found');
    return { data: { requestId: parsed.data.requestId, action: parsed.data.action } };
  });
}
