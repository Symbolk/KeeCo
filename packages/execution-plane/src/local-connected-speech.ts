import { guardSpeechStream, type AsrStreamClient } from '@keeco/asr/portable';
import {
  assetLocalization,
  localizedAssetField,
  type AssetText,
  type AssetI18n
} from '@keeco/contracts';
import { verifyConnectionInstance } from './device-authorization.js';
import { z } from 'zod';
import {
  LocalConnectedModels as PortableConnectedModels,
  isConnectedModel,
  connectedIdentifierOf,
  connectedResourceSchema,
  type ConnectedPrincipal
} from './local-connected-models.js';
import type { ModelView } from '@keeco/model-gateway';

export interface ConnectedSpeechModelView {
  modelTypes?: readonly string[];
  modelFeatures?: readonly string[];
  modelOrigin: import('@keeco/contracts').ModelOrigin;
  modelId: string;
  name: AssetText;
  source: AssetText;
  i18n?: AssetI18n | undefined;
  upstreamModelId?: string;
  providerId?: string;
}

export class LocalConnectedSpeechModels extends PortableConnectedModels {
  constructor(
    private readonly speechDeps: ConstructorParameters<typeof PortableConnectedModels>[0] & {
      dialSpeech(url: URL, deviceKey: string): Promise<AsrStreamClient>;
    }
  ) {
    super(speechDeps);
  }

  async speechModels(principal: ConnectedPrincipal): Promise<ConnectedSpeechModelView[]> {
    const actor = await this.owner(principal);
    const result: ConnectedSpeechModelView[] = [];
    for (const connection of await this.deps.links.list(actor.ownerId)) {
      if (connection.state !== 'connected') continue;
      try {
        const response = z
          .object({
            accountId: z.string(),
            speechModels: z.array(connectedResourceSchema).default([])
          })
          .parse(await this.request(connection, 'catalog', {}));
        if (response.accountId !== connection.accountId) continue;
        for (const model of response.speechModels)
          result.push({
            modelTypes: ['audio'],
            modelFeatures: ['realtime-transcription'],
            modelId: connectedIdentifierOf(connection, model),
            modelOrigin:
              model.source.kind === 'organization' ? 'cloud-enterprise' : 'cloud-personal',
            name: model.name,
            i18n: model.i18n,
            source: model.source.name,
            ...(model.upstreamModelId ? { upstreamModelId: model.upstreamModelId } : {}),
            ...(model.providerId ? { providerId: model.providerId } : {})
          });
      } catch {
        /* Local configuration remains available when a connection is offline. */
      }
    }
    return result;
  }

  async openSpeech(principal: ConnectedPrincipal, identifier: string) {
    const actor = await this.owner(principal);
    const parts = identifier.slice('connected/'.length).split('/').map(decodeURIComponent);
    if (!isConnectedModel(identifier) || parts.length !== 4)
      throw new Error('speech_resource_invalid');
    const [connectionId, deviceId, tenantId, resourceId] = parts;
    const current = async () => {
      await this.owner(principal);
      const connection = (await this.deps.links.list(actor.ownerId)).find(
        (item) =>
          item.id === connectionId && item.deviceId === deviceId && item.state === 'connected'
      );
      if (!connection) throw new Error('device_access_revoked');
      await verifyConnectionInstance(connection, this.deps.fetchImpl ?? fetch);
      const credential = await this.deps.credentials.outboundCredentialOf(connection.targetScope);
      if (
        credential?.kind !== 'ok' ||
        new URL(credential.baseUrl).href !== new URL(connection.baseUrl).href
      )
        throw new Error('device_access_revoked');
      return { connection, credential };
    };
    return guardSpeechStream(
      async () => {
        const { connection, credential } = await current();
        const url = new URL(`${connection.baseUrl}/api/v1/device-resources/speech`);
        if (
          url.protocol !== 'https:' &&
          !(url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))
        )
          throw new Error('speech_secure_transport_required');
        url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
        url.searchParams.set('modelId', resourceId!);
        url.searchParams.set('tenantId', tenantId!);
        return this.speechDeps.dialSpeech(url, credential.deviceKey);
      },
      async () => {
        await current();
      }
    );
  }

  override async views(
    principal: ConnectedPrincipal,
    operation: 'language' | 'all' = 'language'
  ): Promise<ModelView[]> {
    const language = await super.views(principal, operation);
    if (operation === 'language') return language;
    const speech = await this.speechModels(principal);
    return [
      ...language,
      ...speech.map((item): ModelView & { providerName: string } => ({
        id: decodeURIComponent(item.modelId.split('/')[4]!),
        tenantId: decodeURIComponent(item.modelId.split('/')[3]!),
        providerId: item.providerId ?? decodeURIComponent(item.modelId.split('/')[1]!),
        ownerUserId: null,
        modelId: item.modelId,
        ...assetLocalization(item),
        name: assetLocalization(item).name ?? item.modelId,
        providerName: localizedAssetField(item, 'source'),
        legacyModelIds: [],
        upstreamModelId: item.upstreamModelId ?? item.modelId,
        upstreamModelName: null,
        baseModelName: null,
        modelVendor: null,
        modelTypes: ['audio'],
        modelFeatures: ['realtime-transcription'],
        nativeProtocols: ['dashscope.asr.realtime'],
        protocolCapabilities: {},
        webSearchEnabled: false,
        contextLength: null,
        maxOutputTokens: null,
        modelSource: 'enterprise',
        pricing: null,
        status: 'enabled',
        createdAt: '',
        updatedAt: '',
        enterpriseProvided: item.modelOrigin === 'cloud-enterprise',
        modelAccessSource:
          item.modelOrigin === 'cloud-enterprise' ? 'enterprise' : 'account-authorized',
        modelOrigin: item.modelOrigin
      }))
    ];
  }
}
