import { z } from 'zod';
import { appStoreOwnerSchema, type AppStoreOwner } from '@keeco/contracts';
import { AppStoreError } from './catalog.js';

const scopeSchema = z.enum(['connection', 'provider-app']);
export const appStoreCredentialReferenceInputSchema = z
  .strictObject({
    owner: appStoreOwnerSchema,
    tenantId: z.string().min(1).max(200),
    scope: scopeSchema,
    recordId: z.uuidv7(),
    externalIdentity: z
      .strictObject({
        providerId: z.string().regex(/^[a-z][a-z0-9-]{0,99}$/),
        providerAppId: z.uuidv7(),
        externalAccountId: z.uuidv7(),
        identityKind: z.enum(['user', 'app'])
      })
      .optional(),
    authority: z.strictObject({ kind: scopeSchema, id: z.uuidv7() }),
    audience: z.strictObject({ itemId: z.uuidv7(), configurationKey: z.string().min(1).max(120) })
  })
  .refine(
    (input) =>
      input.scope === input.authority.kind &&
      input.recordId === input.authority.id &&
      (!input.externalIdentity || input.scope === 'connection')
  );
export type AppStoreCredentialReferenceInput = z.infer<
  typeof appStoreCredentialReferenceInputSchema
>;
export interface AppStoreCredentialReference extends AppStoreCredentialReferenceInput {
  id: string;
  createdAt: string;
  revokedAt: string | null;
}
export interface AppStoreCredentialUse {
  itemId: string;
  configurationKey: string;
  secretRef: string;
}
/** Metadata persistence only. Callers must go through the service's original-domain authority. */
export interface AppStoreCredentialReferenceStore {
  issue(input: AppStoreCredentialReferenceInput): Promise<AppStoreCredentialReference>;
  get(owner: AppStoreOwner, id: string): Promise<AppStoreCredentialReference | null>;
  revoke(owner: AppStoreOwner, id: string): Promise<AppStoreCredentialReference | null>;
}
export interface AppStoreCredentialReferenceAuthorities {
  /** Wrap only the concrete sealed store's describeRecord, never a legacy fallback reader. */
  describeRecord(
    tenantId: string,
    address: {
      scope: AppStoreCredentialReferenceInput['scope'];
      recordId: string;
    }
  ): Promise<{ configured: boolean }>;
  /** Trusted original-domain ownership, current state and audience checks; existence is not authority. */
  authorizeIssue(input: AppStoreCredentialReferenceInput): Promise<boolean>;
  authorizeReference(
    owner: AppStoreOwner,
    reference: AppStoreCredentialReference,
    use: AppStoreCredentialUse
  ): Promise<boolean>;
  /** Management authority remains available after credential removal/revocation. */
  authorizeRevoke(owner: AppStoreOwner, reference: AppStoreCredentialReference): Promise<boolean>;
}
export function credentialReferenceInput(input: unknown): AppStoreCredentialReferenceInput {
  const result = appStoreCredentialReferenceInputSchema.safeParse(input);
  if (!result.success) throw new AppStoreError('app_store_invalid');
  return result.data;
}
const sameOwner = (a: AppStoreOwner, b: AppStoreOwner) => a.kind === b.kind && a.id === b.id;

/** Issues and authorizes non-secret references. No payload read or secret resolution port exists. */
export class AppStoreCredentialReferenceService {
  constructor(
    private readonly store: AppStoreCredentialReferenceStore,
    private readonly authorities: AppStoreCredentialReferenceAuthorities
  ) {}

  private async allowed(check: (() => Promise<boolean>) | undefined): Promise<boolean> {
    if (!check) throw new AppStoreError('app_store_unavailable');
    try {
      return (await check()) === true;
    } catch {
      throw new AppStoreError('app_store_unavailable');
    }
  }
  private async present(input: AppStoreCredentialReferenceInput): Promise<boolean> {
    return this.allowed(
      this.authorities?.describeRecord &&
        (async () =>
          (
            await this.authorities.describeRecord(input.tenantId, {
              scope: input.scope,
              recordId: input.recordId
            })
          ).configured === true)
    );
  }
  async issue(input: AppStoreCredentialReferenceInput): Promise<AppStoreCredentialReference> {
    const parsed = credentialReferenceInput(input);
    if (
      !(await this.allowed(
        this.authorities?.authorizeIssue && (() => this.authorities.authorizeIssue(parsed))
      )) ||
      !(await this.present(parsed))
    )
      throw new AppStoreError('app_store_forbidden');
    return this.store.issue(parsed);
  }
  async authorize(
    owner: AppStoreOwner,
    references: readonly string[],
    uses?: readonly AppStoreCredentialUse[]
  ): Promise<boolean> {
    if (!appStoreOwnerSchema.safeParse(owner).success) return false;
    const ids = new Set(references);
    if (!ids.size) return !uses?.length;
    if (
      !uses?.length ||
      uses.some((use) => !ids.has(use.secretRef)) ||
      [...ids].some((id) => !uses.some((use) => use.secretRef === id))
    )
      return false;
    for (const use of uses) {
      if (!z.uuidv7().safeParse(use.secretRef).success) return false;
      const reference = await this.store.get(owner, use.secretRef);
      if (
        !reference ||
        !sameOwner(owner, reference.owner) ||
        reference.revokedAt ||
        use.itemId !== reference.audience.itemId ||
        use.configurationKey !== reference.audience.configurationKey
      )
        return false;
      if (
        !(await this.allowed(
          this.authorities?.authorizeReference &&
            (() => this.authorities.authorizeReference(owner, reference, use))
        )) ||
        !(await this.present(reference))
      )
        return false;
    }
    // Original-domain checks may await. Recheck revocation after them; this is
    // still management preflight, never a lease for a later secret consumer.
    for (const id of ids) {
      const current = await this.store.get(owner, id);
      if (!current || current.revokedAt) return false;
    }
    return true;
  }
  async revoke(owner: AppStoreOwner, id: string): Promise<AppStoreCredentialReference> {
    if (!appStoreOwnerSchema.safeParse(owner).success || !z.uuidv7().safeParse(id).success)
      throw new AppStoreError('app_store_invalid');
    const reference = await this.store.get(owner, id);
    if (!reference || !sameOwner(owner, reference.owner))
      throw new AppStoreError('app_store_forbidden');
    if (
      !(await this.allowed(
        this.authorities?.authorizeRevoke &&
          (() => this.authorities.authorizeRevoke(owner, reference))
      ))
    )
      throw new AppStoreError('app_store_forbidden');
    const revoked = await this.store.revoke(owner, id);
    if (!revoked) throw new AppStoreError('app_store_not_found');
    return revoked;
  }
}
