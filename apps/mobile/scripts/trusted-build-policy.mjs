/** Both native engines run the same portable dependency closure and async ownership model. */
export const trustedSupportedSyntax = { 'async-await': false, 'async-generator': false };
export const trustedForbiddenInputs = [
  {
    pattern: /packages\/plugin-platform\/src\/resources\//u,
    label: 'server plugin resource management'
  },
  { pattern: /(^|\/)node_modules\/pg\//u, label: 'pg (PostgreSQL client)' },
  {
    pattern: /packages\/cordis-plugin-loader\/src\/(internal|platform-node)\.ts$/u,
    label: 'Node module loader'
  },
  {
    pattern: /packages\/harness\/src\/runtime\/platform-node\.ts$/u,
    label: 'Node runtime facilities'
  },
  { pattern: /(^|\/)node:/u, label: 'a Node builtin import (node:)' }
];
