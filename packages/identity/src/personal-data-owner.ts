/** Data ownership is local installation identity or a cloud account, never both. */
export type PersonalDataOwner =
  | { readonly ownerId: string; readonly accountId?: never }
  | { readonly accountId: string; readonly ownerId?: never };

export function personalDataOwnerId(owner: PersonalDataOwner): string {
  if (Boolean(owner.ownerId) === Boolean(owner.accountId))
    throw new Error('personal_data_owner_ambiguous');
  return owner.ownerId ?? owner.accountId!;
}

export function personalDataOwnerRef(owner: PersonalDataOwner): PersonalDataOwner {
  personalDataOwnerId(owner);
  return owner.ownerId ? { ownerId: owner.ownerId } : { accountId: owner.accountId! };
}
