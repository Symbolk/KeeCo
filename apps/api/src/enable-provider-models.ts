import { providerCatalogModel } from '@keeco/contracts/provider-catalog-model';
import { z } from 'zod';
import { isChatModelCandidate, LANGUAGE_PROTOCOLS } from '@keeco/contracts/language-protocol';
import {
  CatalogError,
  type CatalogActor,
  type ModelCatalogService,
  type ModelView
} from '@keeco/model-gateway';

export const enableProviderModelsSchema = z.object({
  providerId: z.string().min(1),
  teamId: z.string().min(1).optional(),
  protocol: z.enum(LANGUAGE_PROTOCOLS),
  upstreamModelIds: z.array(z.string().min(1).max(256)).min(1)
});

type Batch = z.infer<typeof enableProviderModelsSchema>;
type Outcome =
  | { upstreamModelId: string; modelCatalogId: string; needsPricing: boolean }
  | { upstreamModelId: string; error: string };

export async function enableProviderModels(
  service: ModelCatalogService,
  actor: CatalogActor,
  batch: Batch
) {
  const { providerId, protocol, teamId } = batch;
  const provider = await service.getProvider(actor, providerId);
  if (provider.status !== 'active' || provider.credentialStatus !== 'ok')
    throw new CatalogError('model_route_unavailable', 409, '请先启用供应商并配置有效凭据。');

  // Refresh the saved connection once. Stale selections never turn into new catalog entries.
  const discovered = new Map(
    (await service.discoverModels(actor, providerId, protocol)).map((model) => [
      model.upstreamModelId,
      model
    ])
  );
  async function readCatalog() {
    const rows = await service.listModels(actor, 'platform', { providerId });
    const index = new Map<string, ModelView | null>();
    for (const row of rows)
      index.set(row.upstreamModelId, index.has(row.upstreamModelId) ? null : row);
    return index;
  }
  const readGrantedIds = async () =>
    new Set(
      (await service.listGrants(actor))
        .filter(
          (grant) =>
            grant.scope === 'team' && grant.subjectId === teamId && grant.status === 'active'
        )
        .map((grant) => grant.modelCatalogId)
    );
  let [catalog, grantedIds] = await Promise.all([
    readCatalog(),
    teamId ? readGrantedIds() : new Set<string>()
  ]);

  function existingModel(upstreamModelId: string) {
    const match = catalog.get(upstreamModelId);
    if (match === null)
      throw new CatalogError(
        'modelhub_conflict',
        409,
        '该上游 ID 对应多个目录模型，请在团队模型池中选择具体模型。'
      );
    return match;
  }

  async function enable(upstreamModelId: string) {
    const metadata = discovered.get(upstreamModelId);
    if (!metadata)
      throw new CatalogError('modelhub_not_found', 404, '供应商列表已变更，请重新读取模型。');
    let model = existingModel(upstreamModelId);
    if (!model) {
      if (!isChatModelCandidate(upstreamModelId))
        throw new CatalogError(
          'modelhub_protocol_unsupported',
          400,
          '请在模型配置中选择此模型的专用协议。'
        );
      try {
        model = await service.createModel(
          actor,
          providerCatalogModel({
            providerId,
            providerKey: provider.providerKey,
            upstreamModelId,
            protocol,
            contextLength: metadata.contextLength,
            maxOutputTokens: metadata.maxOutputTokens
          })
        );
      } catch (error) {
        if (!(error instanceof CatalogError) || error.httpStatus !== 409) throw error;
        // A concurrent import may have won the public alias. Reuse only the same provider and upstream ID.
        catalog = await readCatalog();
        model = existingModel(upstreamModelId);
        if (!model) throw error;
      }
    }
    if (model.status === 'disabled') {
      try {
        model = await service.updateModel(actor, model.id, { status: 'enabled' });
      } catch (error) {
        if (!(error instanceof CatalogError) || error.code !== 'model_revision_drift') throw error;
        model = await service.getModel(actor, model.id);
        if (
          model.status !== 'enabled' ||
          model.providerId !== providerId ||
          model.upstreamModelId !== upstreamModelId
        )
          throw error;
      }
    }
    if (teamId && !grantedIds.has(model.id)) {
      try {
        await service.createGrant(actor, {
          modelCatalogId: model.id,
          scope: 'team',
          subjectId: teamId
        });
      } catch (error) {
        if (!(error instanceof CatalogError) || error.code !== 'modelhub_conflict') throw error;
        grantedIds = await readGrantedIds();
        if (!grantedIds.has(model.id)) throw error;
      }
    }
    return { upstreamModelId, modelCatalogId: model.id, needsPricing: model.pricing == null };
  }

  const results: Outcome[] = [];
  for (const upstreamModelId of new Set(batch.upstreamModelIds)) {
    try {
      results.push(await enable(upstreamModelId));
    } catch (error) {
      if (!(error instanceof CatalogError)) throw error;
      if (error.httpStatus === 401 || error.httpStatus === 403) throw error;
      results.push({ upstreamModelId, error: error.message });
    }
  }
  return { results };
}
