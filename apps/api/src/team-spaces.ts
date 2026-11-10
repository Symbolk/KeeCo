import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  TeamSpaceError,
  type TeamSpaceService,
  type IdentityAuthentication
} from '@keeco/identity';
import {
  acceptTeamInvitationSchema,
  createTeamSpaceSchema,
  teamInvitationSchema,
  teamMemberRoleSchema,
  teamMembersSchema,
  teamSpaceViewSchema
} from '@keeco/contracts';

export function registerTeamSpaceRoutes(app: FastifyInstance, teams: TeamSpaceService): void {
  const run = async (
    request: FastifyRequest,
    reply: FastifyReply,
    work: (source: IdentityAuthentication) => Promise<unknown>
  ): Promise<unknown> => {
    const principal = request.sessionPrincipal;
    const source =
      request.accountPrincipal?.authentication ??
      principal?.accountAuthentication ??
      principal?.authenticatedUserId ??
      principal?.user.id;
    if (!source) return reply.code(401).send({ error: { code: 'authentication_required' } });
    try {
      return await work(source);
    } catch (error) {
      if (!(error instanceof TeamSpaceError)) throw error;
      const status =
        error.code === 'team_forbidden'
          ? 403
          : error.code === 'invalid_team_input'
            ? 400
            : ['last_team_owner', 'identity_conflict', 'invitation_used'].includes(error.code)
              ? 409
              : 404;
      return reply.code(status).send({ error: { code: error.code, requestId: request.id } });
    }
  };
  const invalid = (reply: FastifyReply) =>
    reply.code(400).send({ error: { code: 'invalid_team_input' } });
  app.post('/api/v1/team-spaces', (request, reply) =>
    run(request, reply, async (source) => {
      const body = createTeamSpaceSchema.safeParse(request.body);
      if (!body.success) return invalid(reply);
      const result = await teams.create(source, body.data.name);
      return reply.code(201).send(teamSpaceViewSchema.parse(result));
    })
  );
  app.get<{ Params: { teamId: string } }>('/api/v1/team-spaces/:teamId/members', (request, reply) =>
    run(request, reply, async (source) => ({
      data: teamMembersSchema.parse(await teams.members(source, request.params.teamId))
    }))
  );
  app.post<{ Params: { teamId: string } }>(
    '/api/v1/team-spaces/:teamId/invitations',
    (request, reply) =>
      run(request, reply, async (source) => {
        const body = teamInvitationSchema.safeParse(request.body ?? {});
        if (!body.success) return invalid(reply);
        return reply
          .code(201)
          .send(await teams.invite(source, request.params.teamId, body.data.expiresInHours));
      })
  );
  app.post<{ Params: { teamId: string; invitationId: string } }>(
    '/api/v1/team-spaces/:teamId/invitations/:invitationId/revoke',
    (request, reply) =>
      run(request, reply, async (source) => {
        await teams.revokeInvitation(source, request.params.teamId, request.params.invitationId);
        return { status: 'revoked' };
      })
  );
  app.post('/api/v1/team-spaces/invitations/accept', (request, reply) =>
    run(request, reply, async (source) => {
      const body = acceptTeamInvitationSchema.safeParse(request.body);
      if (!body.success) return invalid(reply);
      return teamSpaceViewSchema.parse(await teams.accept(source, body.data.token));
    })
  );
  app.post<{ Params: { teamId: string; contextId: string } }>(
    '/api/v1/team-spaces/:teamId/members/:contextId/role',
    (request, reply) =>
      run(request, reply, async (source) => {
        const body = teamMemberRoleSchema.safeParse(request.body);
        if (!body.success) return invalid(reply);
        await teams.setRole(
          source,
          request.params.teamId,
          request.params.contextId,
          body.data.role
        );
        return { status: 'updated' };
      })
  );
  app.post<{ Params: { teamId: string; contextId: string } }>(
    '/api/v1/team-spaces/:teamId/members/:contextId/remove',
    (request, reply) =>
      run(request, reply, async (source) => {
        await teams.remove(source, request.params.teamId, request.params.contextId);
        return { status: 'removed' };
      })
  );
}
