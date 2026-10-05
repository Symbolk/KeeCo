// HISTORICAL prototype verification, not the live /ux entry or production APIs.
const fs = require('node:fs');
const assert = require('node:assert/strict');
const { JSDOM, VirtualConsole } = require('jsdom');
const errors = [];
const vc = new VirtualConsole();
vc.on('jsdomError', (e) => {
  if (e.type !== 'css-parsing' && !e.message.includes('CSS')) errors.push(e);
});
const dom = new JSDOM(fs.readFileSync(__dirname + '/archived-prototype.html', 'utf8'), {
  runScripts: 'dangerously',
  pretendToBeVisual: true,
  virtualConsole: vc,
  beforeParse(window) {
    window.confirm = () => false;
    Object.defineProperty(window, 'innerWidth', { value: 1440, writable: true });
    Object.defineProperty(window.HTMLElement.prototype, 'clientWidth', {
      get() {
        if (this.id === 'area')
          return window.document.getElementById('screen').classList.contains('phone') ? 370 : 1300;
        return 1440;
      }
    });
    Object.defineProperty(window.HTMLElement.prototype, 'clientHeight', {
      get() {
        return 800;
      }
    });
  }
});
const { window } = dom,
  doc = window.document,
  api = window.DesktopUX;
assert.ok(api, 'prototype boots');
const catalog = JSON.parse(doc.getElementById('catalog').textContent);
assert.equal(catalog.length, 24);
assert.equal(
  catalog
    .filter((a) => /^(tenant|platform|personal)\./.test(a.id))
    .reduce((n, a) => n + a.pages.length, 0),
  31
);
let files = api.snapshot().wins.find((w) => w.app === 'files');
const input = doc.getElementById(files.id).querySelector('.filter');
input.value = '产品';
input.dispatchEvent(new window.Event('input'));
api.mode(files.id, 'maximized');
api.minimize(files.id);
assert.equal(api.snapshot().wins.find((w) => w.id === files.id).resume, 'maximized');
assert.equal(doc.querySelectorAll(`[data-restore="${files.id}"]`).length, 1);
api.restore(files.id);
assert.equal(api.snapshot().wins.find((w) => w.id === files.id).mode, 'maximized');
assert.equal(doc.getElementById(files.id).querySelector('.filter').value, '产品');
assert.equal(doc.querySelectorAll(`[data-restore="${files.id}"]`).length, 0);
api.open('files', true);
assert.equal(api.snapshot().wins.filter((w) => w.app === 'files').length, 2);
api.open('settings', true);
api.open('settings', true);
assert.equal(api.snapshot().wins.filter((w) => w.app === 'settings').length, 1);
const setting = api.snapshot().wins.find((w) => w.app === 'settings');
const conversation = api.open('collaboration');
const draft = doc.getElementById(conversation.id).querySelector('.draft');
draft.value = '需要保留的说明';
draft.dispatchEvent(new window.Event('input'));
api.minimize(conversation.id);
api.restore(conversation.id);
assert.equal(doc.getElementById(conversation.id).querySelector('.draft').value, '需要保留的说明');
doc.getElementById(conversation.id).querySelector('[data-cmd=close]').click();
assert.ok(
  api.snapshot().wins.some((w) => w.id === conversation.id),
  'cancel close retains dirty window'
);
api.mode(files.id, 'snap-left');
api.minimize(files.id);
api.mode(setting.id, 'snap-left');
api.restore(files.id);
assert.equal(
  api.snapshot().wins.find((w) => w.id === files.id).mode,
  'floating',
  'occupied snap slot restores floating'
);
for (const app of catalog) {
  const win = api.open(app.id);
  const el = doc.getElementById(win.id);
  for (let i = 0; i < app.pages.length; i++) {
    el.querySelector(`[data-page="${i}"]`).click();
    assert.equal(
      el.querySelector('.side .selected').textContent.replace('待接通', ''),
      app.pages[i].label
    );
    assert.ok(el.querySelector('.reference-button'));
    assert.ok(app.pages[i].source);
    if (app.id === 'settings' && i === 0) assert.ok(el.textContent.includes('常用设置'));
    if (app.pages[i].pending) assert.ok(el.textContent.includes('尚未接通'));
  }
}
const manifest = JSON.parse(fs.readFileSync(__dirname + '/reference-manifest.json', 'utf8'));
const crypto = require('node:crypto');
const path = require('node:path');
for (const item of manifest.evidence) {
  const source = fs.readFileSync(path.resolve(__dirname, '../../..', item.source));
  assert.equal(
    crypto.createHash('sha256').update(source).digest('hex').slice(0, 12),
    item.hash,
    item.source + ' changed; review reference before regenerating'
  );
}
assert.equal(
  doc.querySelector('#keeco-logo').getAttribute('src').startsWith('data:image/svg+xml'),
  true
);
assert.equal(errors.length, 0, errors.map((e) => e.message).join('\n'));
console.log(
  'Prototype verified: 24 apps, 31 management pages; minimize/restore, filter/draft retention, multi-instance, singleton and occupied-snap behavior.'
);
window.close();
