export class OpsStoreUnavailable extends Error {}
export interface OpsAction {
  id: string;
  action: string;
  resourceId: string;
  actorId: string;
  note: string;
}
export interface OpsStore {
  runs(): Promise<
    { id: string; status: string; created_at: string | Date; updated_at: string | Date }[]
  >;
  auditTrail(): Promise<(OpsAction & { createdAt: string })[]>;
  recordAction(input: OpsAction): Promise<void>;
}
