import { AsrError } from '@keeco/asr';
import { CatalogError, resolveModelRoute, type ModelCatalogStore } from '@keeco/model-gateway';
import type { Pool } from 'pg';
import { REALTIME_ASR_PROTOCOL } from './speech-models.js';

export class EnterpriseSpeechBinding {
  constructor(
    private readonly db: Pool,
    private readonly store: ModelCatalogStore
  ) {}

  async current(tenantId: string) {
    const { rows } = await this.db.query<{ model_catalog_id: string; name: string }>(
      `SELECT b.model_catalog_id, t.name FROM enterprise_speech_model_bindings b
       JOIN identity_tenants t ON t.id=b.tenant_id
       WHERE b.tenant_id=$1 AND t.kind='organization' AND t.status='active'`,
      [tenantId]
    );
    return rows[0];
  }

  async settings(tenantId: string) {
    const bound = await this.current(tenantId);
    const options = [];
    for (const model of await this.store.listModels(tenantId, {})) {
      if (model.ownerUserId !== null || model.status !== 'enabled') continue;
      try {
        const { route, provider } = await resolveModelRoute(
          this.store,
          model,
          REALTIME_ASR_PROTOCOL
        );
        const url = URL.parse(provider.baseUrl);
        if (
          !url ||
          !['https:', 'wss:'].includes(url.protocol) ||
          url.username ||
          url.password ||
          url.search ||
          url.hash ||
          /8k/i.test(route.upstreamModelId) ||
          provider.ownerUserId !== null
        )
          continue;
        options.push({ modelId: model.id, name: model.name || model.modelId });
      } catch (error) {
        if (!(error instanceof CatalogError)) throw error;
      }
    }
    return { modelId: bound?.model_catalog_id ?? null, options };
  }

  async update(tenantId: string, modelId: unknown) {
    if (modelId === null) {
      await this.db.query('DELETE FROM enterprise_speech_model_bindings WHERE tenant_id=$1', [
        tenantId
      ]);
    } else {
      if (
        typeof modelId !== 'string' ||
        !(await this.settings(tenantId)).options.some((m) => m.modelId === modelId)
      )
        throw new AsrError('asr_invalid', '请选择本企业已配置的实时转写模型。');
      const write = await this.db.query(
        `INSERT INTO enterprise_speech_model_bindings(tenant_id,model_catalog_id)
         SELECT t.id,m.id FROM identity_tenants t JOIN models m ON m.tenant_id=t.id
         WHERE t.id=$1 AND m.id=$2 AND t.kind='organization' AND t.status='active'
           AND m.owner_user_id IS NULL AND NOT m.deleted AND m.status='enabled'
         ON CONFLICT(tenant_id) DO UPDATE SET model_catalog_id=EXCLUDED.model_catalog_id`,
        [tenantId, modelId]
      );
      if (!write.rowCount) throw new AsrError('asr_invalid', '企业转写模型不可用。');
    }
    return this.settings(tenantId);
  }
}
