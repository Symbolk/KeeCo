import { assetLocalization, localizedText } from '@keeco/contracts';
/**
 * Desktop (Node) connected-models registrar (phase 5d enterprise, 2026-10-23).
 *
 * The registrar itself now lives ONE package down —
 * `@keeco/execution-plane/portable` (`local-connected-models.ts` +
 * `device-model-stream.ts`), extracted verbatim so the mobile trusted host
 * federates enterprise device-models through the SAME availability,
 * resolution, authority/client, goal-budget and default-owner logic. This
 * module is the Node SPEECH layer on top: the realtime speech relay dials a
 * websocket (`@keeco/asr`), a transport only this host carries, so
 * `speechModels`/`openSpeech` and the 'all'-views merge subclass the shared
 * class here. Desktop behavior and every export name are unchanged.
 */
import { guardSpeechStream, type SpeechModelView } from './speech-models.js';
import { dialSpeechRelay } from './speech-relay-client.js';
import { z } from 'zod';
import {
  LocalConnectedModels as PortableConnectedModels,
  isConnectedModel,
  connectedIdentifierOf,
  connectedResourceSchema,
  type ConnectedPrincipal
} from '@keeco/execution-plane/portable';
import type { ModelView } from '@keeco/model-gateway';

export { isConnectedModel };

export class LocalConnectedModels extends PortableConnectedModels {
  async speechModels(principal: ConnectedPrincipal): Promise<SpeechModelView[]> {
    const actor = await this.owner(principal);
    const result: SpeechModelView[] = [];
    for (const connection of await this.deps.links.list(actor.accountId)) {
      if (connection.state !== 'connected') continue;
      try {
        const response = z
          .object({ accountId: z.string(), speechModels: z.array(connectedResourceSchema).default([]) })
          .parse(await this.request(connection, 'catalog', {}));
        if (response.accountId !== connection.accountId) continue;
        for (const model of response.speechModels)
          result.push({
            modelId: connectedIdentifierOf(connection, model),
            name: model.name,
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
      const connection = (await this.deps.links.list(actor.accountId)).find(
        (item) =>
          item.id === connectionId && item.deviceId === deviceId && item.state === 'connected'
      );
      if (!connection) throw new Error('device_access_revoked');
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
        return dialSpeechRelay(url, credential.deviceKey);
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
        name: assetLocalization({ name: item.name }).name ?? {},
        providerName: localizedText(item.source),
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
        enterpriseProvided: true
      }))
    ];
  }
}
