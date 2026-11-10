export interface ModelhubDisplayRecord {
  baseModelName?: string | null;
  displayName?: string | null;
  modelId?: string | null;
  upstreamModelId?: string | null;
  providerName?: string | null;
  providerId?: string | null;
}

export interface ModelhubDisplayMeta {
  name: string;
  providerLabel?: string;
  duplicateDisplayName: boolean;
}

export function modelhubDisplayName(
  model: ModelhubDisplayRecord | null | undefined,
  fallback = '未知模型'
): string {
  return firstText(model?.displayName, model?.baseModelName, model?.modelId) ?? fallback;
}

export function modelhubProviderLabel(
  model: ModelhubDisplayRecord | null | undefined
): string | undefined {
  return firstText(model?.providerName, model?.providerId);
}

export function modelhubDisplayMeta(
  model: ModelhubDisplayRecord | null | undefined,
  models: readonly ModelhubDisplayRecord[] = []
): ModelhubDisplayMeta {
  const name = modelhubDisplayName(model);
  const duplicateDisplayName = modelhubHasDuplicateDisplayName(model, models);
  return {
    name,
    providerLabel: duplicateDisplayName ? modelhubProviderLabel(model) : undefined,
    duplicateDisplayName
  };
}

export function modelhubDisplayLabel(
  model: ModelhubDisplayRecord | null | undefined,
  models: readonly ModelhubDisplayRecord[] = []
): string {
  const meta = modelhubDisplayMeta(model, models);
  return meta.providerLabel ? `${meta.name}（${meta.providerLabel}）` : meta.name;
}

export function modelhubHasDuplicateDisplayName(
  model: ModelhubDisplayRecord | null | undefined,
  models: readonly ModelhubDisplayRecord[]
): boolean {
  if (!model || models.length < 2) return false;
  const nameKey = normalizeDisplayKey(modelhubDisplayName(model, ''));
  if (!nameKey) return false;

  const providerKeys = new Set<string>();
  for (const item of models) {
    if (normalizeDisplayKey(modelhubDisplayName(item, '')) !== nameKey) continue;
    providerKeys.add(modelhubProviderIdentity(item));
  }
  return providerKeys.size > 1;
}

function modelhubProviderIdentity(model: ModelhubDisplayRecord): string {
  return (
    normalizeDisplayKey(modelhubProviderLabel(model)) ||
    normalizeDisplayKey(firstText(model.modelId, model.upstreamModelId)) ||
    'unknown'
  );
}

function normalizeDisplayKey(value: string | undefined): string {
  return (value ?? '').trim().toLocaleLowerCase();
}

function firstText(...values: Array<string | null | undefined>): string | undefined {
  for (const value of values) {
    const text = value?.trim();
    if (text) return text;
  }
  return undefined;
}
