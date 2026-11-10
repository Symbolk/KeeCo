import { expect, it } from 'vitest';
import { newEntityId } from '@keeco/ids';
import { SecretsBox, generateMasterKey } from '@keeco/secrets';
import {
  InMemoryModelCatalogStore,
  ModelCatalogService,
  PersonalLocalModelAccessPolicy,
  TenantScopeModelAccessPolicy,
  ProviderCredentialResolver,
  ProviderProbe
} from '@keeco/model-gateway';
import { modelAuthorityOf } from '../packages/execution-plane/src/model-authority.js';

it.each(['local-personal', 'cloud-personal', 'cloud-enterprise'] as const)(
  'keeps %s ownership consistent between the catalog and execution regardless of API location',
  async (origin) => {
    const store = new InMemoryModelCatalogStore();
    const credentials = new ProviderCredentialResolver(
      new SecretsBox({ masterKey: generateMasterKey() })
    );
    const policy =
      origin === 'local-personal'
        ? new PersonalLocalModelAccessPolicy(store)
        : new TenantScopeModelAccessPolicy(
            store,
            undefined,
            async () => origin === 'cloud-enterprise'
          );
    const service = new ModelCatalogService(
      store,
      credentials,
      new ProviderProbe({ store, credentials }),
      policy
    );
    const actor = {
      tenantId: newEntityId(),
      userId: newEntityId(),
      admin: true,
      managementScope: 'own' as const
    };
    const provider = await service.createProvider(actor, {
      providerKey: 'isolated',
      name: 'Same provider',
      baseUrl:
        origin === 'local-personal' ? 'https://provider.example/v1' : 'http://127.0.0.1:1234/v1',
      apiKey: 'isolated-not-a-real-key'
    });
    const model = await service.createModel(actor, {
      providerId: provider.id,
      modelId: 'same-model',
      upstreamModelId: 'same-upstream',
      name: 'Same model',
      protocol: 'openai.chat'
    });
    const rows = await service.listModelsForUser(actor, 'execution');
    expect(rows.find((row) => row.id === model.id)).toMatchObject({
      modelOrigin: origin,
      enterpriseProvided: origin === 'cloud-enterprise',
      modelAccessSource: origin === 'cloud-enterprise' ? 'enterprise' : 'self-connected'
    });
    await service.savePreference(actor, { modelScope: 'personal', defaultModelId: model.id });
    expect((await service.defaultPreferenceView(actor)).modelAccessSource).toBe(
      origin === 'cloud-enterprise' ? 'enterprise' : 'self-connected'
    );
    if (origin !== 'cloud-enterprise') {
      const sharedActor = { ...actor, managementScope: 'platform' as const };
      const sharedProvider = await service.createProvider(sharedActor, {
        providerKey: 'shared',
        name: 'Granted',
        baseUrl: 'https://provider.example/v1',
        apiKey: 'metadata-only'
      });
      const shared = await service.createModel(sharedActor, {
        providerId: sharedProvider.id,
        modelId: 'shared',
        upstreamModelId: 'shared',
        name: 'Granted',
        protocol: 'openai.chat'
      });
      expect(
        (await service.listModelsForUser(actor, 'execution')).find((row) => row.id === shared.id)
          ?.modelAccessSource
      ).toBe('account-authorized');
      await service.savePreference(actor, { modelScope: 'personal', defaultModelId: shared.id });
      expect((await service.defaultPreferenceView(actor)).modelAccessSource).toBe(
        'account-authorized'
      );
    }
    const resolved = await modelAuthorityOf(store, policy, credentials).resolveAuthorized(
      actor,
      model.id
    );
    expect(resolved).toMatchObject({
      modelOrigin: origin,
      modelCatalogId: model.id,
      providerId: provider.id,
      upstreamModelId: 'same-upstream',
      providerBaseUrl: provider.baseUrl
    });
  }
);
