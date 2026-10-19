import { Context } from '@keeco/cordis';
import { createOfficePlugin } from '@keeco/plugins/builtin/office';
import type { ExecutionWorkerOptions } from '@keeco/execution-plane';

/** Test composition root matching the CLI's official Cordis Office mount. */
export function cordisOfficeMount(): NonNullable<ExecutionWorkerOptions['mountOffice']> {
  return async (options) => {
    const root = new Context();
    const fiber = root.plugin(createOfficePlugin(options));
    await fiber;
    return { host: root.office, release: () => fiber.dispose() };
  };
}
