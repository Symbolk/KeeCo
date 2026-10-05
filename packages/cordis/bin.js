#!/usr/bin/env node

import { Context } from '@keeco/cordis';
import { pathToFileURL } from 'node:url';
import Loader from '@keeco/cordis-plugin-loader';

const ctx = new Context();
ctx.baseUrl = pathToFileURL(process.cwd()).href + '/';

await ctx.plugin(Loader);
await ctx.loader.create({
  name: '@keeco/cordis-plugin-include',
  config: {
    path: './cordis.yml'
  }
});
