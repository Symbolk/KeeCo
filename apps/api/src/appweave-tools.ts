import { pathToFileURL } from 'node:url';
import { join } from 'node:path';
import type { z } from 'zod';
import { producerTools, type ProducerToolOptions } from './producer-tools.js';

export async function appWeaveTools(options: ProducerToolOptions) {
  const { definitions } = (await import(
    pathToFileURL(join(options.directory, 'engine/tools.mjs')).href
  )) as {
    definitions: [string, 'engine' | 'browser', string, z.ZodObject][];
  };
  return producerTools(
    'appweave',
    options,
    'engine/host-adapter.mjs',
    definitions.map(([id, component, description, schema]) => ({
      id,
      description,
      schema,
      sideEffect: /\.(list|read|inspect)$/.test(id) ? 'none' : 'external-unknown',
      display: { provider: '灵玑•织语', operation: description.split(/[；，。]/)[0]! },
      readOnlyBrowser: (args) => component === 'browser' && args.mode === 'record',
      resources: component === 'browser' ? 'browser' : 'host',
      capabilities:
        id === 'appweave.skills.install'
          ? ['plugins.install']
          : id === 'appweave.skills.export'
            ? ['artifacts.write']
            : []
    }))
  );
}
