import { AsyncLocalStorage } from 'node:async_hooks';
import { isPromise } from 'node:util/types';
import { serialize, deserialize } from 'node:v8';
import { isAbsolute } from 'node:path';
import { installRuntimePlatform, type RuntimePlatform } from './platform.js';

const platform: RuntimePlatform = {
  asyncContext: <T>() => new AsyncLocalStorage<T>(),
  isPromise,
  isAbsolutePath: isAbsolute,
  checkpoint: { serialize, deserialize }
};
installRuntimePlatform(platform);
