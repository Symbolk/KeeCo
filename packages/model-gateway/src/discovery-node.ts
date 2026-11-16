import {
  ProviderProbe as PortableProviderProbe,
  type ProviderProbeOptions as PortableOptions
} from './discovery.js';
import { createModelProviderFetch } from './provider-transport.js';

export type ProviderProbeOptions = Omit<PortableOptions, 'fetchImpl'> & {
  fetchImpl?: typeof fetch;
};

/** Web probes use the same DNS and destination policy as Web inference by default. */
export class ProviderProbe extends PortableProviderProbe {
  constructor(options: ProviderProbeOptions) {
    super({
      ...options,
      fetchImpl: options.fetchImpl ?? createModelProviderFetch({ allowPrivate: false })
    });
  }
}
