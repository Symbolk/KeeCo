import type { AssetLocalization } from '@keeco/contracts';
import { formatTokenWindow, parseTokenWindow } from './format';
import type { ModelSource, ProviderKind } from './api/types';

export type ModelReferenceStatus = 'stable' | 'preview' | 'deprecated';
export type ModelReferenceModality = 'text' | 'image' | 'audio' | 'video';
export type TokenWindowValue = number | string;

export interface ModelProviderReference {
  id: string;
  name: string;
  company: string;
  /** Compatibility discriminator consumed by the existing endpoint editor. */
  kind: ProviderKind;
  aliases: string[];
  baseUrls: string[];
  websiteUrl: string;
  docsUrl: string;
  region: 'CN' | 'US' | 'GLOBAL';
  description: string;
}

export interface ModelReference extends AssetLocalization {
  id: string;
  providerId: string;
  displayName: string;
  publisher: string;
  releasedAt?: string;
  status: ModelReferenceStatus;
  modelSource: ModelSource;
  modelIds: string[];
  defaultModelId: string;
  aliases: string[];
  modelTypes: string[];
  capabilities: string[];
  modalities: ModelReferenceModality[];
  contextLength: TokenWindowValue;
  maxOutputTokens?: TokenWindowValue;
  description: string;
  strengths: string[];
  pricingNote: string;
  docsUrl: string;
  sourceUrls: string[];
  verifiedAt: string;
}

export interface ModelReferenceCatalog {
  version: string;
  verifiedAt: string;
  providers: ModelProviderReference[];
  models: ModelReference[];
}

export let MODEL_REFERENCE_CATALOG: ModelReferenceCatalog = {
  version: '',
  verifiedAt: '',
  providers: [],
  models: []
};
export let MODEL_REFERENCE_PROVIDERS = MODEL_REFERENCE_CATALOG.providers;
export let MODEL_REFERENCES = MODEL_REFERENCE_CATALOG.models;
export let MODEL_REFERENCE_VERSION = MODEL_REFERENCE_CATALOG.version;
export let MODEL_REFERENCE_VERIFIED_AT = MODEL_REFERENCE_CATALOG.verifiedAt;

export const MODEL_REFERENCE_BY_ID = new Map(MODEL_REFERENCES.map((model) => [model.id, model]));
export const MODEL_REFERENCE_PROVIDER_BY_ID = new Map(
  MODEL_REFERENCE_PROVIDERS.map((provider) => [provider.id, provider])
);

export function getModelReferenceProvider(model: Pick<ModelReference, 'providerId'>) {
  return MODEL_REFERENCE_PROVIDER_BY_ID.get(model.providerId);
}

export function findModelReference(input: {
  modelId?: string;
  upstreamModelId?: string;
  displayName?: string;
  providerName?: string;
  providerBaseUrl?: string;
}): ModelReference | undefined {
  const candidates = [
    input.modelId,
    input.upstreamModelId,
    stripPersonalPrefix(input.modelId),
    stripPersonalPrefix(input.upstreamModelId),
    input.displayName
  ]
    .map(normalizeReferenceToken)
    .filter(Boolean);
  if (candidates.length === 0) return undefined;

  const provider = findModelProviderReference({
    name: input.providerName,
    baseUrl: input.providerBaseUrl
  });

  const exact = MODEL_REFERENCES.find((model) => {
    if (provider && model.providerId !== provider.id) return false;
    return modelReferenceTokens(model).some((token) => candidates.includes(token));
  });
  if (exact) return exact;

  return MODEL_REFERENCES.find((model) =>
    modelReferenceTokens(model).some((token) => candidates.includes(token))
  );
}

export function findModelReferenceByPublicId(publicModelId?: string) {
  const normalized = normalizeReferenceToken(publicModelId);
  if (!normalized) return undefined;
  return MODEL_REFERENCES.find((model) =>
    modelPublicIdentifierTokens(model).some((token) => token === normalized)
  );
}

export function modelReferencePublicIdentifiers(model: ModelReference) {
  return Array.from(new Set([model.defaultModelId, ...model.modelIds].filter(Boolean)));
}

export function modelReferenceContextLength(model: Pick<ModelReference, 'contextLength'>) {
  return parseTokenWindow(model.contextLength) ?? 0;
}

export function modelReferenceContextLengthLabel(model: Pick<ModelReference, 'contextLength'>) {
  if (typeof model.contextLength === 'string') return model.contextLength.trim();
  return formatTokenWindow(model.contextLength);
}

export function modelReferenceMaxOutputTokens(model: Pick<ModelReference, 'maxOutputTokens'>) {
  if (model.maxOutputTokens === undefined || model.maxOutputTokens === '') return null;
  return parseTokenWindow(model.maxOutputTokens);
}

export function findModelProviderReference(input: {
  id?: string;
  name?: string;
  kind?: string;
  baseUrl?: string;
}): ModelProviderReference | undefined {
  const id = normalizeReferenceToken(input.id);
  if (id && MODEL_REFERENCE_PROVIDER_BY_ID.has(id)) {
    return MODEL_REFERENCE_PROVIDER_BY_ID.get(id);
  }

  const name = normalizeReferenceToken(input.name);
  const kind = normalizeReferenceToken(input.kind);
  const baseUrl = normalizeUrl(input.baseUrl);

  return MODEL_REFERENCE_PROVIDERS.find((provider) => {
    if (baseUrl && provider.baseUrls.some((url) => normalizeUrl(url) === baseUrl)) return true;
    const tokens = [
      provider.id,
      provider.name,
      provider.company,
      provider.kind,
      ...provider.aliases,
      ...provider.baseUrls
    ].map(normalizeReferenceToken);
    if (name && tokens.includes(name)) return true;
    return Boolean(kind && tokens.includes(kind));
  });
}

export function modelReferenceSourceLabel(source: ModelSource) {
  if (source === 'open') return '开源';
  if (source === 'closed') return '闭源';
  return '未知';
}

export function modelReferenceStatusLabel(status: ModelReferenceStatus) {
  if (status === 'stable') return '稳定';
  if (status === 'preview') return '预览';
  return '弃用';
}

export function formatModelReferenceDate(value?: string) {
  if (!value) return '-';
  return value;
}

function modelReferenceTokens(model: ModelReference) {
  return [model.id, model.displayName, ...modelPublicIdentifierTokens(model), ...model.aliases]
    .map(normalizeReferenceToken)
    .filter(Boolean);
}

function modelPublicIdentifierTokens(model: ModelReference) {
  return modelReferencePublicIdentifiers(model).map(normalizeReferenceToken).filter(Boolean);
}

function stripPersonalPrefix(value?: string) {
  if (!value) return value;
  return value.replace(/^my[-_]+/i, '');
}

function normalizeReferenceToken(value?: string) {
  return (value ?? '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '')
    .replace(/[._]+/g, '-')
    .replace(/：/g, ':');
}

function normalizeUrl(value?: string) {
  const raw = (value ?? '').trim().replace(/\/+$/, '');
  return raw ? raw.toLowerCase() : '';
}

/** The community snapshot is the sole public-definition authority. */
export function installModelReferenceCatalog(catalog: ModelReferenceCatalog) {
  MODEL_REFERENCE_CATALOG = catalog;
  MODEL_REFERENCE_PROVIDERS = catalog.providers;
  MODEL_REFERENCES = catalog.models;
  MODEL_REFERENCE_VERSION = catalog.version;
  MODEL_REFERENCE_VERIFIED_AT = catalog.verifiedAt;
  MODEL_REFERENCE_BY_ID.clear();
  MODEL_REFERENCE_PROVIDER_BY_ID.clear();
  for (const model of catalog.models) MODEL_REFERENCE_BY_ID.set(model.id, model);
  for (const provider of catalog.providers)
    MODEL_REFERENCE_PROVIDER_BY_ID.set(provider.id, provider);
}
