// Authenticate inside the actual desktop main frame. Only the isolated automation
// driver can transfer its HttpOnly cookie to a second test context.
import assert from 'node:assert/strict';
import { constants } from 'node:fs';
import { open, realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';

/** @param {import('playwright').Page} page @param {string} origin @param {string} name */
export async function desktopOwner(page, origin, name, path = '/api/v1/auth/local-host') {
  assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/);
  await page.waitForURL((url) => url.origin === origin);
  const { status, identity } = await page.evaluate(async (url) => {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'x-keeco-local-bootstrap': '1' },
      credentials: 'include'
    });
    return { status: response.status, identity: await response.json() };
  }, path);
  assert.equal(status, 200);
  assert.equal(identity.kind, 'local-owner');
  assert.equal(typeof identity.ownerId, 'string');
  assert.equal('accountId' in identity, false);
  const cookie = (await page.context().cookies(origin)).find((item) => item.name === name);
  assert.ok(cookie?.httpOnly);
  return { identity, cookie };
}

/** Read only the proof-backed cookie exported for this isolated host and origin. */
export async function acceptanceHostCookie(dataRoot, origin) {
  assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/);
  const root = await realpath(dirname(dataRoot));
  assert.equal(dirname(root), await realpath(tmpdir()));
  assert.match(basename(root), /^keeco-agent-login-live-[a-zA-Z0-9]+$/);
  assert.equal(basename(dataRoot), 'data');
  const file = await open(join(root, 'host.cookie'), constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const stat = await file.stat();
    assert.ok(stat.isFile() && stat.size <= 8192, 'Invalid acceptance cookie file');
    if (process.platform !== 'win32') assert.equal(stat.mode & 0o077, 0);
    const host = JSON.parse(await file.readFile('utf8'));
    assert.equal(host.origin, origin);
    assert.ok(typeof host.cookie === 'string' && /^[^=;\s]+=[^;\s]+$/.test(host.cookie));
    return host.cookie;
  } finally {
    await file.close();
  }
}
