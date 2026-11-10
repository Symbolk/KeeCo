import { collaborationDefaultsSchema, type CollaborationDefaults } from '@keeco/contracts';
import type { Pool } from 'pg';

export type { CollaborationDefaults } from '@keeco/contracts';

export interface CollaborationDefaultsOwner {
  tenantId: string;
  userId: string;
}

export interface CollaborationDefaultsStore {
  read(owner: CollaborationDefaultsOwner): Promise<CollaborationDefaults | null>;
  write(
    owner: CollaborationDefaultsOwner,
    defaults: CollaborationDefaults
  ): Promise<CollaborationDefaults>;
}

/** UI fallback only; an absent row does not pretend a model/profile was selected. */
export const unsetCollaborationDefaults = (): CollaborationDefaults => ({
  modelPreference: '',
  permissionMode: 'on_demand',
  thinkingEffort: 'standard',
  speedPreference: 'balanced',
  pluginIds: []
});

export class InMemoryCollaborationDefaultsStore implements CollaborationDefaultsStore {
  private readonly rows = new Map<string, CollaborationDefaults>();
  async read(owner: CollaborationDefaultsOwner): Promise<CollaborationDefaults | null> {
    return structuredClone(this.rows.get(JSON.stringify([owner.tenantId, owner.userId])) ?? null);
  }
  async write(
    owner: CollaborationDefaultsOwner,
    value: CollaborationDefaults
  ): Promise<CollaborationDefaults> {
    const defaults = collaborationDefaultsSchema.parse(value);
    this.rows.set(JSON.stringify([owner.tenantId, owner.userId]), defaults);
    return structuredClone(defaults);
  }
}

export class PgCollaborationDefaultsStore implements CollaborationDefaultsStore {
  constructor(private readonly pool: Pool) {}
  async read(owner: CollaborationDefaultsOwner): Promise<CollaborationDefaults | null> {
    const result = await this.pool.query<{
      model_preference: string;
      permission_mode: string;
      thinking_effort: string;
      speed_preference: string;
      plugin_ids: unknown;
    }>(
      `SELECT model_preference, permission_mode, thinking_effort, speed_preference, plugin_ids
        FROM collaboration_defaults WHERE tenant_id=$1 AND user_id=$2`,
      [owner.tenantId, owner.userId]
    );
    const row = result.rows[0];
    if (!row) return null;
    return collaborationDefaultsSchema.parse({
      modelPreference: row.model_preference,
      permissionMode: row.permission_mode,
      thinkingEffort: row.thinking_effort,
      speedPreference: row.speed_preference,
      pluginIds: row.plugin_ids
    });
  }
  async write(
    owner: CollaborationDefaultsOwner,
    value: CollaborationDefaults
  ): Promise<CollaborationDefaults> {
    const defaults = collaborationDefaultsSchema.parse(value);
    await this.pool.query(
      `INSERT INTO collaboration_defaults
      (tenant_id,user_id,model_preference,permission_mode,thinking_effort,speed_preference,plugin_ids,updated_at)
      VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,now())
      ON CONFLICT (tenant_id,user_id) DO UPDATE SET model_preference=EXCLUDED.model_preference,
      permission_mode=EXCLUDED.permission_mode,thinking_effort=EXCLUDED.thinking_effort,
      speed_preference=EXCLUDED.speed_preference,plugin_ids=EXCLUDED.plugin_ids,updated_at=now()`,
      [
        owner.tenantId,
        owner.userId,
        defaults.modelPreference,
        defaults.permissionMode,
        defaults.thinkingEffort,
        defaults.speedPreference,
        JSON.stringify(defaults.pluginIds)
      ]
    );
    return defaults;
  }
}
