import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { AsyncLocalStorage } from 'node:async_hooks';

import {
  setDefaultAgentRuntimeDeepEqual,
  setDefaultAgentRuntimeHash,
  setDefaultAgentRuntimeInvocationOrigin
} from './platform-facilities.js';

/**
 * Node reference implementations of the agent-runtime facility ports,
 * installed as the process default by the package barrel. Semantics are the
 * exact Node calls the portable modules used before the seam — no
 * reimplementation, an injection point.
 */
export function installNodeAgentRuntimeFacilities(): void {
  setDefaultAgentRuntimeHash({
    sha256Hex(text) {
      return createHash('sha256').update(text, 'utf8').digest('hex');
    }
  });
  setDefaultAgentRuntimeDeepEqual({
    deepStrictEqual(left, right) {
      return isDeepStrictEqual(left, right);
    }
  });
  const origins = new AsyncLocalStorage<unknown>();
  setDefaultAgentRuntimeInvocationOrigin({
    run(origin, work) {
      return origins.run(origin, work);
    },
    current() {
      return origins.getStore();
    }
  });
}

installNodeAgentRuntimeFacilities();
