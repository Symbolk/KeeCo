import { expect, it } from 'vitest';
import { buildPluginTarget } from '../packages/plugins/src/compatibility/dsh/client-target.js';
import { toBundlePackageSupply } from '@keeco/imports';

function sample(extra = {}) {
  return [
    {
      path: 'package.json',
      content: Buffer.from(
        JSON.stringify({
          name: '@sample/decoration',
          version: '1.0.0',
          type: 'module',
          exports: { '.': './index.js', './client': './client.js' },
          dsh: {
            bundle: { patch: 'cordis.patch.yml' },
            client: {
              platform: 'web',
              immediately: true,
              inject: ['@deepseek-ai/dsh-client-ui-conversation'],
              ...extra
            }
          }
        })
      )
    },
    { path: 'index.js', content: Buffer.from('export function apply() {}') },
    {
      path: 'cordis.patch.yml',
      content: Buffer.from('- insert:\n    - id: decoration\n      name: "@sample/decoration"\n')
    },
    {
      path: 'client.js',
      content: Buffer.from(`window.__ModuleLoader__.load({id:'@sample/decoration',factory(require) {
      const React = require('react'); return {inject:['slots'],apply(ctx) {
        ctx.slots.inject('conversation.composer.dock',()=>ctx.slots.register({name:'conversation.composer.dock',id:'sample'},()=>React.createElement('span',null,'Hello')));
      }};
    }});`)
    }
  ];
}
it('builds separate KeeCo and DSH targets while retaining the tested Client service contract', () => {
  const inbound = buildPluginTarget({
    files: sample(),
    target: 'keeco',
    name: '@sample/keeco-decoration',
    version: '1.0.0'
  });
  expect(inbound.findings).toEqual([]);
  const supply = toBundlePackageSupply(inbound.files);
  expect(
    supply.components.find((component) => component.kind === 'client-module')?.descriptor
  ).toMatchObject({
    moduleId: '@sample/keeco-decoration',
    format: 'dsh-client-v1',
    dependencies: []
  });
  expect(
    Buffer.from(inbound.files.find((file) => file.path === 'client.js')!.content).toString()
  ).toContain('"@sample/keeco-decoration"');
  const outbound = buildPluginTarget({
    files: inbound.files,
    target: 'dsh',
    name: '@sample/dsh-decoration',
    version: '1.0.0'
  });
  expect(outbound.findings).toEqual([]);
  const manifest = JSON.parse(
    Buffer.from(outbound.files.find((file) => file.path === 'package.json')!.content).toString()
  );
  expect(manifest.dsh.client.inject).toContain('@deepseek-ai/dsh-client-ui-conversation');
  expect(outbound.targetDigest).not.toBe(inbound.targetDigest);
});
it('refuses unimplemented Client modules instead of exporting a misleading compatible target', () => {
  const result = buildPluginTarget({
    files: sample({ inject: ['@deepseek-ai/private-client'] }),
    target: 'keeco',
    name: '@sample/unsupported',
    version: '1.0.0'
  });
  expect(result.files).toEqual([]);
  expect(result.findings.map((finding) => finding.code)).toContain('client-dependency-needs-port');
});
