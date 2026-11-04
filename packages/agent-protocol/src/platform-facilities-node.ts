import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';

import {
  setDefaultAgentProtocolDeepEqual,
  setDefaultAgentProtocolHash
} from './platform-facilities.js';

/**
 * Node reference implementations of the agent-protocol facility ports,
 * installed as the process default by the package barrel — the exact Node
 * calls the context modules used before the seam.
 */
export function installNodeAgentProtocolFacilities(): void {
  setDefaultAgentProtocolHash({
    sha256Hex(text) {
      return createHash('sha256').update(text, 'utf8').digest('hex');
    }
  });
  setDefaultAgentProtocolDeepEqual({
    deepStrictEqual(left, right) {
      return isDeepStrictEqual(left, right);
    }
  });
}

installNodeAgentProtocolFacilities();
