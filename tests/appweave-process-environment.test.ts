import { afterEach, expect, it, vi } from 'vitest';
import { appweaveProcessEnvironment } from '../packages/plugins/src/modules/appweave-mcp/host/process-environment.js';
import { hasServiceEnvironmentAccess } from '../scripts/lib/environment-boundary.mjs';
import ts from 'typescript';

afterEach(() => vi.unstubAllEnvs());

it('passes host process inputs without forwarding ambient service credentials', () => {
  vi.stubEnv('HOME', '/owned/test/home');
  vi.stubEnv('KEECO_SECRET', 'must-stay-in-the-host');
  vi.stubEnv('HTTP_PROXY', 'http://unapproved.invalid');
  vi.stubEnv('APPWEAVE_TRACER_URL', 'http://unapproved.invalid');
  const environment = appweaveProcessEnvironment();
  expect(environment.HOME).toBe('/owned/test/home');
  expect(environment.PATH).toBeTruthy();
  expect(environment).not.toHaveProperty('KEECO_SECRET');
  expect(environment).not.toHaveProperty('HTTP_PROXY');
  expect(environment).not.toHaveProperty('APPWEAVE_TRACER_URL');
});

it('limits AppWeave environment inputs to the trusted stdio executable', () => {
  const parse = (text: string) =>
    ts.createSourceFile('fixture.ts', text, ts.ScriptTarget.Latest, true);
  const adapter = 'packages/plugins/src/modules/appweave-mcp/host/adapter.ts';
  expect(hasServiceEnvironmentAccess(parse('process.env.APPWEAVE_REPO'), adapter)).toBe(false);
  expect(
    hasServiceEnvironmentAccess(parse('process.env.APPWEAVE_REPO'), 'apps/api/src/service.ts')
  ).toBe(true);
  expect(hasServiceEnvironmentAccess(parse('process.env.SECRET'), adapter)).toBe(true);
  expect(hasServiceEnvironmentAccess(parse('({...process.env})'), adapter)).toBe(true);
  expect(
    hasServiceEnvironmentAccess(parse('process.env.APPWEAVE_REPO = "override"'), adapter)
  ).toBe(true);
});
