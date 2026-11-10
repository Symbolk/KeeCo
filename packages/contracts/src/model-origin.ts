/** Configuration ownership, not the physical location of model inference. */
export type ModelOrigin = 'local-personal' | 'cloud-enterprise' | 'cloud-personal';

export function isModelOrigin(value: unknown): value is ModelOrigin {
  return value === 'local-personal' || value === 'cloud-enterprise' || value === 'cloud-personal';
}

/** How this caller obtains the configured model; separate from inference location. */
export type ModelAccessSource = 'self-connected' | 'account-authorized' | 'enterprise';
