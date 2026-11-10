import type { ModelProtocol, ProviderProtocolCheckEvidence, ProviderView } from './api/types';

export type ProviderProtocolVerificationState = 'unverified' | 'passed' | 'failed' | 'stale';

export function latestProviderProtocolCheckEvidence(
  evidence: readonly ProviderProtocolCheckEvidence[],
  protocol: ModelProtocol
): ProviderProtocolCheckEvidence | undefined {
  return evidence
    .filter((item) => item.protocol === protocol)
    .reduce<ProviderProtocolCheckEvidence | undefined>((latest, item) => {
      if (!latest) return item;
      return timestamp(item.createdAt) >= timestamp(latest.createdAt) ? item : latest;
    }, undefined);
}

export function providerProtocolVerificationState(
  provider: Pick<ProviderView, 'updatedAt'>,
  evidence?: ProviderProtocolCheckEvidence
): ProviderProtocolVerificationState {
  if (!evidence) return 'unverified';
  const providerRevision = timestamp(provider.updatedAt);
  const checkedRevision = timestamp(evidence.providerUpdatedAt || evidence.createdAt);
  if (providerRevision > 0 && checkedRevision > 0 && checkedRevision < providerRevision) {
    return 'stale';
  }
  return evidence.status;
}

export function providerProtocolVerificationLabel(
  state: ProviderProtocolVerificationState
): string {
  switch (state) {
    case 'passed':
      return '验证通过';
    case 'failed':
      return '未通过';
    case 'stale':
      return '待重检';
    case 'unverified':
      return '未验证';
  }
}

function timestamp(value?: string) {
  const parsed = value ? Date.parse(value) : Number.NaN;
  return Number.isFinite(parsed) ? parsed : 0;
}
