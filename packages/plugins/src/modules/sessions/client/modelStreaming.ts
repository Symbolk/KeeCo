import type { ModelProtocolCapability } from '@keeco/shared/api/types';

interface ModelStreamingCapabilities {
  protocolCapabilities?: Partial<Record<string, ModelProtocolCapability>>;
}

/** Capability evidence is display-only; the upstream decides whether a stream succeeds. */
export const initialStreamingMode: (model?: ModelStreamingCapabilities) => boolean = () => true;
