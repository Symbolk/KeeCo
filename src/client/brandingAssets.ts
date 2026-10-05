import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

// HTML and React must use the same URL, including its cache version. Derive
// the version from the bytes so replacing the icon changes it on the next build.
const faviconDigest = createHash('sha256')
  .update(readFileSync(new URL('../../public/favicon.ico', import.meta.url)))
  .digest('hex')
  .slice(0, 12);

export const defaultFaviconUrl = `/favicon.ico?v=${faviconDigest}`;
export const brandingAssetDefines = {
  'import.meta.env.VITE_DEFAULT_FAVICON_URL': JSON.stringify(defaultFaviconUrl)
};
