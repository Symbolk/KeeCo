import { expect, it, vi } from 'vitest';
import { newEntityId } from '@keeco/ids';
import {
  AgentPublicationPermissionEvaluator,
  AGENT_SERVICE_LICENSE_RESOURCE,
  type AgentServiceLicenseTerms
} from '@keeco/agent-platform';
import { licenseFixture, type LicenseWorld } from './agent-service-license.js';

export function serviceLicenseDelegationContract(make: () => Promise<LicenseWorld>) {
  it('records a bounded sublicense in the original domain and invalidates descendants when its ancestor is revoked', async () => {
    const w = await make();
    try {
      const f = await licenseFixture(w);
      const parent = await f.service.issue(f.principal, {
        ...f.input,
        terms: { ...f.input.terms, delegation: { allowed: true, maxDepth: 2 } }
      });
      const command = {
        ...f.input,
        idempotencyKey: newEntityId(),
        parent: { id: parent.id, contentDigest: parent.contentDigest },
        terms: { ...f.input.terms, forms: ['a2a' as const] }
      };
      const child = await f.service.issue(f.customer, command);
      expect(child).toMatchObject({
        parent: command.parent,
        issuer: { kind: 'account', id: f.customer.accountId },
        issuerScope: f.customer.scope,
        scope: f.scope,
        creationId: parent.creationId
      });
      expect(
        child.evidence.basis.some(
          (b) => b.id === parent.id && b.contentDigest === parent.contentDigest
        )
      ).toBe(true);
      expect(
        (await f.service.authorizeUse(f.customer, f.scope.tenantId, child.id, f.use)).effect
      ).toBe('allow');
      expect(
        (
          await f.service.authorizeUse(f.customer, f.scope.tenantId, child.id, {
            ...f.use,
            form: 'browser'
          })
        ).effect
      ).toBe('deny');
      const middle = await f.service.issue(f.customer, {
        ...command,
        idempotencyKey: newEntityId(),
        terms: { ...command.terms, delegation: { allowed: true, maxDepth: 1 } }
      });
      const leaf = await f.service.issue(f.principal, {
        ...command,
        idempotencyKey: newEntityId(),
        parent: { id: middle.id, contentDigest: middle.contentDigest }
      });
      expect(
        (await f.service.authorizeUse(f.customer, f.scope.tenantId, leaf.id, f.use)).effect
      ).toBe('allow');
      await f.service.revoke(f.principal, f.scope.tenantId, parent.id);
      expect(
        (await f.service.authorizeUse(f.customer, f.scope.tenantId, leaf.id, f.use)).effect
      ).toBe('deny');
      expect(
        (await f.service.authorizeUse(f.customer, f.scope.tenantId, child.id, f.use)).effect
      ).toBe('deny');
      await expect(f.service.issue(f.customer, command)).rejects.toThrow();
      // The original child issuer can always withdraw their own grant after its parent lapses.
      await f.service.revoke(f.customer, f.scope.tenantId, child.id);
      const reopened = await w.reopen();
      expect(await reopened.store.getServiceLicense(f.scope.tenantId, child.id)).toEqual(child);
      expect(
        await reopened.store.getServiceLicenseRevocation(f.scope.tenantId, child.id)
      ).not.toBeNull();
    } finally {
      await w.close();
    }
  });

  it('refuses every expansion of a parent and distinguishes use permission from further delegation', async () => {
    const w = await make();
    try {
      const f = await licenseFixture(w);
      const terms: AgentServiceLicenseTerms = {
        ...f.input.terms,
        forms: ['a2a'],
        hosts: { kind: 'specified', ids: [f.use.hostId] },
        beneficiaries: {
          kind: 'subjects',
          subjects: [
            { kind: 'account', id: f.customer.accountId },
            { kind: 'account', id: f.principal.accountId }
          ]
        },
        delegation: { allowed: true, maxDepth: 1 }
      };
      const parent = await f.service.issue(f.principal, { ...f.input, terms });
      const command = {
        ...f.input,
        idempotencyKey: newEntityId(),
        parent: { id: parent.id, contentDigest: parent.contentDigest },
        terms: { ...terms, delegation: { allowed: false, maxDepth: 0 } }
      };
      const expansions: Partial<AgentServiceLicenseTerms>[] = [
        { versions: 'all-versions' },
        { beneficiaries: { kind: 'authenticated' } },
        { beneficiaries: { kind: 'subjects', subjects: [{ kind: 'account', id: newEntityId() }] } },
        { forms: ['a2a', 'browser'] },
        { hosts: { kind: 'any' } },
        { hosts: { kind: 'specified', ids: [newEntityId()] } },
        { validFrom: new Date(Date.parse(terms.validFrom) - 1).toISOString() },
        { expiresAt: null },
        { expiresAt: new Date(Date.parse(terms.expiresAt!) + 1).toISOString() },
        { delegation: { allowed: true, maxDepth: 1 } }
      ];
      for (const expansion of expansions) {
        const key = newEntityId();
        await expect(
          f.service.issue(f.customer, {
            ...command,
            idempotencyKey: key,
            terms: { ...command.terms, ...expansion }
          })
        ).rejects.toThrow();
        expect(await w.store.findServiceLicenseByKey(f.scope.tenantId, key)).toBeNull();
      }
      const outsiderId = newEntityId();
      await expect(
        f.service.issue(
          {
            ...f.customer,
            accountId: outsiderId,
            scope: { ...f.customer.scope, userId: outsiderId }
          },
          command
        )
      ).rejects.toThrow();
      await expect(
        f.service.issue(f.customer, {
          ...command,
          parent: { ...command.parent, contentDigest: `sha256:${'0'.repeat(64)}` }
        })
      ).rejects.toThrow();
      await expect(
        f.service.issue(f.customer, {
          ...command,
          parent: { ...command.parent, id: newEntityId() }
        })
      ).rejects.toThrow();
      const child = await f.service.issue(f.customer, command);
      expect(
        (await f.service.authorizeUse(f.principal, f.scope.tenantId, child.id, f.use)).effect
      ).toBe('allow');
      await expect(
        f.service.issue(f.principal, {
          ...command,
          idempotencyKey: newEntityId(),
          parent: { id: child.id, contentDigest: child.contentDigest }
        })
      ).rejects.toThrow();
      // An editor-like resource adapter is not sufficient without an explicit parent.
      const { parent: _parent, ...unbacked } = command;
      await expect(f.service.issue(f.customer, unbacked)).rejects.toThrow();
    } finally {
      await w.close();
    }
  });

  it('replaces a sublicense atomically without dropping or swapping its parent and invalidates it on parent replacement', async () => {
    const w = await make();
    try {
      const f = await licenseFixture(w);
      const parent = await f.service.issue(f.principal, {
        ...f.input,
        terms: { ...f.input.terms, delegation: { allowed: true, maxDepth: 2 } }
      });
      const command = {
        ...f.input,
        idempotencyKey: newEntityId(),
        parent: { id: parent.id, contentDigest: parent.contentDigest }
      };
      const child = await f.service.issue(f.customer, command);
      const replacement = {
        ...command,
        idempotencyKey: newEntityId(),
        supersedes: { id: child.id, contentDigest: child.contentDigest },
        terms: { ...command.terms, forms: ['a2a' as const] }
      };
      const { parent: _parent, ...withoutParent } = replacement;
      await expect(f.service.issue(f.principal, withoutParent)).rejects.toThrow();
      await expect(f.service.issue(f.principal, replacement)).rejects.toThrow();
      const next = await f.service.issue(f.customer, replacement);
      expect(await f.service.issue(f.customer, replacement)).toEqual(next);
      expect(
        (await w.store.getServiceLicenseRevocation(f.scope.tenantId, child.id))?.replacement?.id
      ).toBe(next.id);
      expect(
        (await f.service.authorizeUse(f.customer, f.scope.tenantId, next.id, f.use)).effect
      ).toBe('allow');
      await f.service.issue(f.principal, {
        ...f.input,
        idempotencyKey: newEntityId(),
        supersedes: { id: parent.id, contentDigest: parent.contentDigest }
      });
      expect(
        (await f.service.authorizeUse(f.customer, f.scope.tenantId, next.id, f.use)).effect
      ).toBe('deny');
      await f.service.revoke(f.principal, f.scope.tenantId, next.id);
      const reopened = await w.reopen();
      expect(await reopened.store.getServiceLicense(f.scope.tenantId, next.id)).toEqual(next);
    } finally {
      await w.close();
    }
  });

  it('requires live issuer resolution and current source rights and refuses a missing ancestor', async () => {
    const w = await make();
    try {
      const f = await licenseFixture(w);
      const parent = await f.service.issue(f.principal, {
        ...f.input,
        terms: { ...f.input.terms, delegation: { allowed: true, maxDepth: 1 } }
      });
      const child = await f.service.issue(f.customer, {
        ...f.input,
        idempotencyKey: newEntityId(),
        parent: { id: parent.id, contentDigest: parent.contentDigest }
      });
      const issuer = vi.spyOn(f.authority, 'activeIssuer').mockResolvedValue(false);
      expect(
        (await f.service.authorizeUse(f.customer, f.scope.tenantId, child.id, f.use)).effect
      ).toBe('deny');
      issuer.mockRestore();
      const read = w.store.getServiceLicense.bind(w.store);
      const missing = vi
        .spyOn(w.store, 'getServiceLicense')
        .mockImplementation((tenant, id) =>
          id === parent.id ? Promise.resolve(null) : read(tenant, id)
        );
      expect(
        (await f.service.authorizeUse(f.customer, f.scope.tenantId, child.id, f.use)).effect
      ).toBe('deny');
      missing.mockRestore();
      const { activeIssuer: _activeIssuer, ...withoutIssuer } = f.authority;
      const missingAdapter = new AgentPublicationPermissionEvaluator(
        w.store,
        'account',
        withoutIssuer
      );
      const original = f.port.authorize.bind(f.port);
      const requestCapture = vi.spyOn(f.port, 'authorize');
      await f.service.authorizeUse(f.customer, f.scope.tenantId, child.id, f.use);
      const request = requestCapture.mock.calls.at(-1)![0];
      expect(request.resource.type).toBe(AGENT_SERVICE_LICENSE_RESOURCE);
      expect((await missingAdapter.evaluate(request)).effect).toBe('deny');
      requestCapture.mockRestore();
      expect((await original(request)).effect).toBe('allow');
      let issuersActive = true,
        issuerChecks = 0;
      const identityChange = vi.spyOn(f.authority, 'activeIssuer').mockImplementation(async () => {
        issuerChecks++;
        return issuersActive;
      });
      const artifact = w.store.getCandidateArtifactRevision.bind(w.store);
      const duringRead = vi
        .spyOn(w.store, 'getCandidateArtifactRevision')
        .mockImplementation(async (...args) => {
          const result = await artifact(...args);
          if (issuerChecks >= 4) issuersActive = false;
          return result;
        });
      expect(
        await f.service.authorizeUse(f.customer, f.scope.tenantId, child.id, f.use)
      ).toMatchObject({ effect: 'deny', reason: 'license_issuer_inactive' });
      expect(duringRead).toHaveBeenCalled();
      duringRead.mockRestore();
      identityChange.mockRestore();
      f.enterprise();
      expect(
        (await f.service.authorizeUse(f.customer, f.scope.tenantId, child.id, f.use)).effect
      ).toBe('deny');
    } finally {
      await w.close();
    }
  });

  it('checks the parent again in the original commit transaction after a durable allow', async () => {
    const w = await make();
    try {
      const f = await licenseFixture(w);
      const parent = await f.service.issue(f.principal, {
        ...f.input,
        terms: { ...f.input.terms, delegation: { allowed: true, maxDepth: 1 } }
      });
      const command = {
        ...f.input,
        idempotencyKey: newEntityId(),
        parent: { id: parent.id, contentDigest: parent.contentDigest }
      };
      const insert = w.store.insertServiceLicense.bind(w.store);
      const race = vi
        .spyOn(w.store, 'insertServiceLicense')
        .mockImplementationOnce(async (record) => {
          await f.service.revoke(f.principal, f.scope.tenantId, parent.id);
          return insert(record);
        });
      await expect(f.service.issue(f.customer, command)).rejects.toThrow();
      race.mockRestore();
      expect(
        await w.store.findServiceLicenseByKey(f.scope.tenantId, command.idempotencyKey)
      ).toBeNull();
      expect(
        f.port
          .auditLog()
          .some(
            (entry) =>
              entry.action === 'agent.service-license.issue' &&
              entry.principalId === f.customer.accountId &&
              entry.effect === 'allow'
          )
      ).toBe(true);
    } finally {
      await w.close();
    }
  });

  it('keeps explicit time, foreign source and missing onward-grant rights effective for descendants', async () => {
    const w = await make();
    try {
      let instant = Date.now();
      const f = await licenseFixture(w, () => new Date(instant));
      const noDelegation = await f.service.issue(f.principal, f.input);
      const command = {
        ...f.input,
        idempotencyKey: newEntityId(),
        parent: { id: noDelegation.id, contentDigest: noDelegation.contentDigest }
      };
      await expect(f.service.issue(f.customer, command)).rejects.toThrow();
      const terms = {
        ...f.input.terms,
        expiresAt: new Date(instant + 10_000).toISOString(),
        delegation: { allowed: true, maxDepth: 1 }
      };
      const future = await f.service.issue(f.principal, {
        ...f.input,
        idempotencyKey: newEntityId(),
        terms: { ...terms, validFrom: new Date(instant + 1000).toISOString() }
      });
      await expect(
        f.service.issue(f.customer, {
          ...command,
          parent: { id: future.id, contentDigest: future.contentDigest },
          terms: { ...future.terms, delegation: { allowed: false, maxDepth: 0 } }
        })
      ).rejects.toThrow();
      const parent = await f.service.issue(f.principal, {
        ...f.input,
        idempotencyKey: newEntityId(),
        terms
      });
      const child = await f.service.issue(f.customer, {
        ...command,
        parent: { id: parent.id, contentDigest: parent.contentDigest },
        terms: { ...terms, delegation: { allowed: false, maxDepth: 0 } }
      });
      const allowed = await f.service.authorizeUse(f.customer, f.scope.tenantId, child.id, f.use);
      expect(allowed.effect).toBe('allow');
      if (allowed.effect === 'allow')
        expect(Date.parse(allowed.expiresAt!)).toBeLessThanOrEqual(Date.parse(terms.expiresAt));
      const other = await licenseFixture(w);
      await expect(
        other.service.issue(other.customer, {
          ...other.input,
          parent: { id: parent.id, contentDigest: parent.contentDigest }
        })
      ).rejects.toThrow();
      instant += 11_000;
      expect(
        (await f.service.authorizeUse(f.customer, f.scope.tenantId, child.id, f.use)).effect
      ).toBe('deny');
    } finally {
      await w.close();
    }
  });

  it('supports the explicit 32-hop limit and refuses another grant instead of truncating its evidence', async () => {
    const w = await make();
    try {
      const f = await licenseFixture(w);
      const root = await f.service.issue(f.principal, {
        ...f.input,
        terms: { ...f.input.terms, delegation: { allowed: true, maxDepth: 32 } }
      });
      let previous = root;
      for (let remaining = 31; remaining >= 0; remaining--) {
        previous = await f.service.issue(f.customer, {
          ...f.input,
          idempotencyKey: newEntityId(),
          parent: { id: previous.id, contentDigest: previous.contentDigest },
          terms: { ...f.input.terms, delegation: { allowed: remaining > 0, maxDepth: remaining } }
        });
      }
      const decision = await f.service.authorizeUse(
        f.customer,
        f.scope.tenantId,
        previous.id,
        f.use
      );
      expect(decision.effect).toBe('allow');
      expect(decision.evidence?.basis.some((b) => b.id === root.id)).toBe(true);
      await expect(
        f.service.issue(f.customer, {
          ...f.input,
          idempotencyKey: newEntityId(),
          parent: { id: previous.id, contentDigest: previous.contentDigest }
        })
      ).rejects.toThrow();
      await f.service.revoke(f.principal, f.scope.tenantId, root.id);
      expect(
        (await f.service.authorizeUse(f.customer, f.scope.tenantId, previous.id, f.use)).effect
      ).toBe('deny');
    } finally {
      await w.close();
    }
  }, 60_000);
}
