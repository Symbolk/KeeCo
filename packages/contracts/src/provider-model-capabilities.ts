export const PROVIDER_MODEL_CAPABILITIES = [
  'text-input',
  'image-input',
  'audio-input',
  'video-input',
  'document-input',
  'text-output',
  'image-output',
  'audio-output',
  'video-output',
  'document-output',
  'tools',
  'reasoning',
  'web-search'
] as const;

export type ProviderModelCapability = (typeof PROVIDER_MODEL_CAPABILITIES)[number];
