import { basename, resolve } from 'node:path';

export function checkoutProfile(checkout: string) {
  return resolve(checkout, '..', '.' + basename(checkout) + '-keeco-host');
}
