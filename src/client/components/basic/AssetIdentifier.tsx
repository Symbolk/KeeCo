import './AssetIdentifier.css';

/** Stable catalog identity, kept separate from the localized display name. */
export function AssetIdentifier({ value }: { value?: string }) {
  return value?.trim() ? <span className="asset-identifier">{value}</span> : null;
}
