import type { AppStoreCatalog } from '@keeco/app-store/portable';
import { NativeAppStoreSourceCore } from './app-store-native-core.js';
import {
  previouslyPublishedTodoSharing,
  todoApplicationDescription,
  todoApplicationDescriptions
} from './app-store-todos-history.js';
export {
  previouslyPublishedTodoSharing,
  todoApplicationDescription,
  todoApplicationDescriptions
} from './app-store-todos-history.js';
export class NativeTodoAppStoreSource extends NativeAppStoreSourceCore {
  constructor(catalog: AppStoreCatalog) {
    super(
      catalog,
      todoApplicationDescriptions(),
      [todoApplicationDescription()],
      [previouslyPublishedTodoSharing()]
    );
  }
}
