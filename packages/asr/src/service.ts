import { AsrService as PortableAsrService, type AsrClientFactory } from './service-core.js';
import type { AsrStore } from './store.js';
import { dialAsrProvider } from './outbound/index.js';
export type {
  AsrClientFactory,
  AsrSettingsView,
  AsrPreferenceView,
  UpdateAsrSettingsInput,
  UpdateAsrPreferenceInput
} from './service-core.js';
/** Node default transport; the portable owner requires an explicit host dialer. */
export class AsrService extends PortableAsrService {
  constructor(store: AsrStore, dial: AsrClientFactory = dialAsrProvider) {
    super(store, dial);
  }
}
