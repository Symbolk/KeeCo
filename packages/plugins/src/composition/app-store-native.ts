import type { AppStoreCatalog, AppStoreSourceInput } from '@keeco/app-store';
import { NativeAppStoreSourceCore } from './app-store-native-core.js';
import {
  nativeAppStoreDescriptions,
  nativeAppStoreDescriptionHistory
} from './app-store-native-definitions.js';
import { previouslyPublishedTodoSharing } from './app-store-todos-history.js';
import { retainedNativeSessionsDescriptions } from './app-store-sessions-history.js';

/** Trusted desktop/server shipped set; callers cannot supply descriptions. */
export class NativeAppStoreSource extends NativeAppStoreSourceCore {
  constructor(catalog: AppStoreCatalog) {
    super(catalog, nativeAppStoreDescriptionHistory(), nativeAppStoreDescriptions(), [
      ...retainedNativeSessionsDescriptions.map(
        (value) => JSON.parse(value) as AppStoreSourceInput
      ),
      previouslyPublishedTodoSharing()
    ]);
  }
}
