import { createPublicKey } from 'node:crypto';
/** Bundled first-party adapter release. Only the public verification key ships.
 * Data engine/owner ports are host ABI dependencies, not an arbitrary-code sandbox. */
export const DATA_PACKAGE_NAME = 'keeco-data';
export const DATA_PUBLISHER = 'keeco-data-bundled-0.1';
export const DATA_PUBLIC_KEY = createPublicKey(
  '-----BEGIN PUBLIC KEY-----\nMCowBQYDK2VwAyEAHyMRRIK56rdzLlNxhNrvtX5uu8KP9jhFXO/ByhM+T30=\n-----END PUBLIC KEY-----\n'
);
export const DATA_PACKAGE_FILES = [
  {
    path: 'plugin.json',
    content:
      '{"$schema":"https://agent-plugins.org/schemas/1.0.0/plugin.schema.json","name":"keeco-data","version":"0.1.0","description":"KeeCo 数据插件：在现有会话中统一接入、跨数据查询与证据核验。","extensions":{"keeco.trusted-service":{"abi":"keeco.trusted-service.v1","name":"keeco-data","version":"0.1.0","entry":"service.js","sourceDigest":"sha256:5324c23ac1d2b54ad99b1b4ac4006b9b67c6085e9635ccb606b7e165e4bba1a0","publisher":"keeco-data-bundled-0.1","signature":"oUg7bRRQiw2bwSGh2rMfK4BtkkoMFXN9Syxo92T+zIKL7T7UGyLCpzx2IkHCgoyPUTGyUZrNCJWOhmFJAAD+DQ=="}}}'
  },
  {
    path: 'service.js',
    content:
      'return { async invoke(input, signal) { return ports.perform(input, signal); }, async dispose() {} };'
  }
];
