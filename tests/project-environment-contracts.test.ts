import { expect, it } from 'vitest';
import {
  projectEnvironmentPrepareSchema,
  projectEnvironmentQuerySchema
} from '../packages/contracts/src/project-environments.js';

it.each([undefined, '', 'packages/app'])(
  'accepts a returned project dependency root: %s',
  (root) => {
    const query = root === undefined ? {} : { root };
    expect(projectEnvironmentQuerySchema.parse(query)).toEqual(query);
    expect(
      projectEnvironmentPrepareSchema.parse({ ...query, expectedDigest: 'a'.repeat(64) })
    ).toEqual({ ...query, expectedDigest: 'a'.repeat(64) });
  }
);
it.each(['.', '..', '../other', 'a/../other', '/tmp/project', 'a\\b'])(
  'still rejects invalid dependency roots: %s',
  (root) => {
    expect(projectEnvironmentQuerySchema.safeParse({ root }).success).toBe(false);
    expect(
      projectEnvironmentPrepareSchema.safeParse({ root, expectedDigest: 'a'.repeat(64) }).success
    ).toBe(false);
  }
);
