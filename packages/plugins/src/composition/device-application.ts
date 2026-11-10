import type { AppStoreCatalog } from '@keeco/app-store/portable';
import { NativeAppStoreSourceCore } from './app-store-native-core.js';
import {
  deviceApplicationDescription,
  legacyDeviceApplicationDescription
} from './app-store-device-definition.js';
export {
  deviceApplicationDescription,
  DEVICE_APPLICATION_PERMISSIONS,
  LEGACY_DEVICE_APPLICATION_REVISION,
  DEVICE_APPLICATION_REVISION
} from './app-store-device-definition.js';

/** Same verifier, only the mobile host's shipped definition. No desktop history enters its bundle. */
export class NativeAppStoreSource extends NativeAppStoreSourceCore {
  constructor(catalog: AppStoreCatalog) {
    const descriptions = [deviceApplicationDescription()];
    super(catalog, [legacyDeviceApplicationDescription(), ...descriptions], descriptions);
  }
}
