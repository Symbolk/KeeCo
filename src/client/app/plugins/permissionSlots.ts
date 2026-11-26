import { registerPermissionViews } from '@keeco/plugins/permission-control/client';
import { setPermissionSlotViews } from '@keeco/shared/pluginUI/permissionControlSlots';

// The permission approval outlets are host-private; the app entry imports this
// module for its side effect so shared plugin infrastructure never imports the
// plugin business directly.
setPermissionSlotViews(registerPermissionViews);
