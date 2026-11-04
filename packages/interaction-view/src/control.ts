import { randomBytes } from 'node:crypto';
import { ControlChannel as Core } from './control-core.js';
export * from './control-core.js';
export class ControlChannel extends Core {
  constructor(...args: ConstructorParameters<typeof Core>) {
    const [store, executor, transforms, now, token] = args;
    super(
      store,
      executor,
      transforms,
      now,
      token ?? (() => `ctl_${randomBytes(32).toString('base64url')}`)
    );
  }
}
