import { ModuleLoader } from './internal.js';
import { installLoaderPlatform } from './platform.js';

installLoaderPlatform({
  environment: () =>
    process.env.CORDIS_SHARED ? JSON.parse(process.env.CORDIS_SHARED) : { startTime: Date.now() },
  internal: () => ModuleLoader.fromInternal(),
  importModule: (name) => import(/* @vite-ignore */ name)
});
