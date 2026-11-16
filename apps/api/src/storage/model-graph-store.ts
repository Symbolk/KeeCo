/** Protocol metadata shares the model's authoritative database and tenant scope. */
export interface ModelGraphStore {
  get(tenantId: string, modelId: string): Promise<{ graph: unknown } | null>;
  set(tenantId: string, modelId: string, graph: unknown, actorUserId: string): Promise<boolean>;
}
