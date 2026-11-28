/* global document */
import assert from 'node:assert/strict';
import { app, BrowserWindow, ipcMain, webContents, nativeImage } from 'electron';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createServer } from 'node:http';
import { newEntityId } from '@keeco/ids';
import { PlaywrightProvider, pinnedPlaywrightVersion } from '@keeco/browser-use-playwright';
import { installWebContentsGuards } from '../../apps/desktop/dist/window-security.js';
import { HOST_IPC } from '../../apps/desktop/dist/protocol.js';
import { NativeBrowserHost } from '../../apps/desktop/dist/native-browser.js';

// Standalone Electron process; no application entrypoint, database, profile or
// configured provider is opened. All browser storage belongs to this fixture.
const root = process.env.KEECO_NATIVE_BROWSER_TEST_ROOT;
if (!root) throw Error('isolated_test_root_required');
app.setPath('userData', join(root, 'electron'));
void (async () => {
  app.on('window-all-closed', () => {});
  await app.whenReady();
  const window = new BrowserWindow({
    show: false,
    width: 900,
    height: 700,
    webPreferences: {
      preload: new URL('../../apps/desktop/src/preload.cjs', import.meta.url).pathname,
      webviewTag: true,
      sandbox: true,
      contextIsolation: true,
      // Other development windows can occlude this isolated fixture. Keep its
      // native compositor running; background behavior is tested by unbinding.
      backgroundThrottling: false,
      nodeIntegration: false
    }
  });
  const host = new NativeBrowserHost(() => window);
  installWebContentsGuards(
    app,
    () => `http://127.0.0.1:${port}`,
    (contents) => host.owns(contents),
    (contents, preferences, params) => host.allowWebview(contents, preferences, params)
  );
  window.webContents.on('will-attach-webview', (event, preferences, params) => {
    if (!host.allowWebview(window.webContents, preferences, params)) event.preventDefault();
  });
  window.webContents.on('did-attach-webview', (_event, contents) => host.attachGuest(contents));
  ipcMain.handle(HOST_IPC.nativeBrowserPages, () => host.pages());
  ipcMain.handle(HOST_IPC.nativeBrowserPresent, (_event, input) => host.present(input));
  const renderer = await readFile(join(root, 'renderer.js'));
  const server = createServer((request, response) => {
    if (request.url === '/shell') {
      response.setHeader('content-type', 'text/html');
      response.end(
        '<div id=surface style="position:fixed;left:20px;top:30px;width:800px;height:600px"></div><div id=pool></div><script src="/renderer.js"></script>'
      );
    } else if (request.url === '/renderer.js') {
      response.setHeader('content-type', 'application/javascript');
      response.end(renderer);
    } else if (request.url === '/download') {
      response.writeHead(200, {
        'content-type': 'text/plain',
        'content-disposition': 'attachment; filename="evidence.txt"'
      });
      response.end('shared-page-download');
    } else {
      response.setHeader('content-type', 'text/html');
      response.end(
        '<title>Native fixture</title><input id="name"><button onclick="document.querySelector(\'input\').value=\'clicked\'">Click</button><input type="file"><a href="/download">Download</a><div id="output"></div>'
      );
    }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  await window.loadURL(`http://127.0.0.1:${port}/shell`);
  window.show();
  let forbiddenRequests = 0;
  const forbidden = createServer((_request, response) => {
    forbiddenRequests++;
    response.end('must not be reached');
  });
  await new Promise((resolve) => forbidden.listen(0, '127.0.0.1', resolve));
  const forbiddenPort = forbidden.address().port;
  const provider = new PlaywrightProvider({
    nativeBrowser: host,
    launch: { rootDir: root, devServices: [{ host: '127.0.0.1', port, label: 'fixture' }] },
    attachments: {
      write: async () => ({ attachmentId: newEntityId() }),
      open: async () => ({ refused: 'not-found' })
    }
  });
  const spec = () => ({
    resourceId: newEntityId(),
    nodeId: newEntityId(),
    kind: 'browser',
    launchMode: 'isolated',
    providerId: 'playwright',
    providerVersion: pinnedPlaywrightVersion()
  });
  const open = async () => {
    const { binding } = await provider.open(spec(), new AbortController().signal);
    provider.noteBinding(binding.resourceId, binding);
    return binding;
  };
  let code = 0;
  try {
    const binding = await open();
    await window.webContents.executeJavaScript(
      `window.fixtureBind(${JSON.stringify(binding.resourceId)})`
    );
    await provider.navigate(binding, `http://127.0.0.1:${port}/`);
    await provider.borrowApplicationPage(
      binding,
      async () => {},
      async (page) => {
        await page.locator('#name').fill('agent');
        await page.getByRole('button', { name: 'Click', exact: true }).click();
        assert.equal(await page.locator('#name').inputValue(), 'clicked');
        assert.equal(page.context().pages().length, 1);
        const cdp = await page.context().newCDPSession(page);
        const { targetInfo } = await cdp.send('Target.getTargetInfo');
        await assert.rejects(
          cdp.send('Target.attachToTarget', { targetId: 'foreign-target', flatten: true }),
          /native_browser_target_unknown/
        );
        await assert.rejects(
          cdp.send('Target.createBrowserContext'),
          /native_browser_page_command_denied/
        );
        const grant = await provider.nativePresentation(binding, true, Date.now() + 9000);
        assert.equal(
          host.present({ token: grant.token, viewport: { width: 800, height: 600 } }),
          true
        );
        await provider.borrowApplicationPage(
          binding,
          async () => {},
          async (borrowed) => {
            assert.equal(borrowed, page);
          },
          { fence: 1, readOnly: true }
        );
        assert.equal(
          host.present({ token: grant.token, viewport: { width: 800, height: 600 } }),
          true
        );
        const pageId = host.pages().find((entry) => entry.presented).id;
        const guestId = await window.webContents.executeJavaScript(
          `document.querySelector('[data-native-page="${pageId}"]').getWebContentsId()`
        );
        const contents = webContents.fromId(guestId);
        assert.equal(contents.getType(), 'webview');
        assert.equal(await page.evaluate(() => typeof window.keecoHost), 'undefined');
        assert.equal(await page.evaluate(() => typeof process), 'undefined');
        assert.equal(
          (await contents.debugger.sendCommand('Target.getTargetInfo')).targetInfo.targetId,
          targetInfo.targetId
        );
        window.show();
        window.focus();
        window.webContents.focus();
        await window.webContents.executeJavaScript(
          'new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))'
        );
        const handoff = await window.webContents.executeJavaScript(`(() => {
          const button = document.querySelector('#handoff');
          const rect = button.getBoundingClientRect();
          const x = Math.round(rect.x + rect.width / 2), y = Math.round(rect.y + rect.height / 2);
          return { x, y, hit: document.elementFromPoint(x, y)?.id };
        })()`);
        assert.equal(handoff.hit, 'handoff', 'existing controls stay above the native guest');
        for (const type of ['mouseMove', 'mouseDown', 'mouseUp'])
          window.webContents.sendInputEvent({
            type,
            x: handoff.x,
            y: handoff.y,
            button: 'left',
            clickCount: 1
          });
        await window.webContents.executeJavaScript(`new Promise((resolve, reject) => {
          const started = Date.now();
          const check = () => {
            if (document.querySelector('#surface').dataset.handoff === 'true') resolve();
            else if (Date.now() - started > 2000) reject(Error('native_overlay_click_timeout'));
            else requestAnimationFrame(check);
          };
          check();
        })`);
        assert.equal(
          await window.webContents.executeJavaScript(
            `document.querySelector('#surface').dataset.handoff`
          ),
          'true'
        );
        contents.focus();
        await page.locator('#name').focus();
        await new Promise((resolve) => setTimeout(resolve, 100));
        let lastInputDenied = false;
        contents.on('before-input-event', (event) => {
          lastInputDenied = event.defaultPrevented;
        });
        contents.sendInputEvent({ type: 'keyDown', keyCode: 'H' });
        contents.sendInputEvent({ type: 'char', keyCode: 'H' });
        contents.sendInputEvent({ type: 'keyUp', keyCode: 'H' });
        await page.waitForFunction(
          () => document.querySelector('#name').value.includes('H'),
          undefined,
          { timeout: 3000 }
        );
        assert.match(await page.locator('#name').inputValue(), /H/);
        await provider.inhibitNative(binding.resourceId);
        assert.equal(
          host.present({ token: grant.token, viewport: { width: 800, height: 600 } }),
          false
        );
        contents.sendInputEvent({ type: 'keyDown', keyCode: 'X' });
        await new Promise((resolve) => setTimeout(resolve, 20));
        assert.equal(lastInputDenied, true);
        assert.equal((await page.locator('#name').inputValue()).includes('X'), false);
        await page.locator('#name').fill('after-handback');
        assert.equal(await page.locator('#name').inputValue(), 'after-handback');
        await page.locator('#name').press('End');
        await page.keyboard.type('!');
        assert.equal(await page.locator('#name').inputValue(), 'after-handback!');
        await cdp.detach();
        await page.evaluate(() => {
          document.body.style.background = '#12ab34';
        });
        const screenshot = nativeImage.createFromBuffer(await page.screenshot());
        const pixel = [...screenshot.toBitmap().subarray(0, 4)];
        assert.deepEqual(
          pixel,
          [0x34, 0xab, 0x12, 0xff],
          'agent screenshot must contain only the guest, never the shell'
        );
        const captures = [];
        const stream = await provider.startScreencast(binding.resourceId, (frame) =>
          captures.push(frame)
        );
        assert.ok(stream);
        await stream.refresh();
        for (let attempt = 0; captures.length === 0 && attempt < 100; attempt++)
          await new Promise((resolve) => setTimeout(resolve, 25));
        assert.ok(captures.some((frame) => frame.bytes.length > 100 && frame.deviceWidth > 0));
        await stream.stop();
        // Continuous media must use the guest compositor, independently of JPEG
        // delivery. This synthetic video exercises the real Chromium media path.
        const videoGrant = await provider.nativePresentation(binding, true, Date.now() + 9000);
        assert.equal(
          host.present({ token: videoGrant.token, viewport: { width: 800, height: 600 } }),
          true
        );
        assert.equal(
          await window.webContents.executeJavaScript(
            `new Promise((resolve, reject) => {
              const started = Date.now();
              const check = () => {
                const hit = document.elementFromPoint(400, 400)?.tagName;
                if (hit === 'WEBVIEW') resolve(hit);
                else if (Date.now() - started > 2000) reject(Error('native_video_not_visible: ' + JSON.stringify({ hit, hidden: document.hidden, scroll: [scrollX, scrollY], active: document.activeElement?.tagName, root: document.querySelector('.native-browser-viewport')?.getAttribute('style'), guest: document.querySelector('webview')?.getAttribute('style') })));
                else setTimeout(check, 16);
              };
              check();
            })`
          ),
          'WEBVIEW'
        );
        const media = await page.evaluate(async () => {
          const canvas = document.createElement('canvas');
          canvas.width = 640;
          canvas.height = 360;
          const ctx = canvas.getContext('2d');
          const video = document.createElement('video');
          video.muted = true;
          video.width = 640;
          video.height = 360;
          video.srcObject = canvas.captureStream(60);
          document.body.append(video);
          let running = true,
            animation = 0,
            painted = 0;
          const paint = () => {
            ctx.fillStyle = ++painted % 2 ? '#e42' : '#28c';
            ctx.fillRect(0, 0, 640, 360);
            if (running) animation = window.requestAnimationFrame(paint);
          };
          paint();
          await video.play();
          const result = await new Promise((resolve) => {
            let start,
              frames = 0;
            const next = (now, metadata) => {
              start ??= {
                time: now,
                frames: metadata.presentedFrames,
                dropped: video.getVideoPlaybackQuality().droppedVideoFrames,
                painted
              };
              frames++;
              if (now - start.time >= 1800)
                resolve({
                  frames,
                  fps: ((metadata.presentedFrames - start.frames) * 1000) / (now - start.time),
                  quality: video.getVideoPlaybackQuality().droppedVideoFrames - start.dropped,
                  sourceFps: ((painted - start.painted) * 1000) / (now - start.time)
                });
              else video.requestVideoFrameCallback(next);
            };
            video.requestVideoFrameCallback(next);
          });
          running = false;
          window.cancelAnimationFrame(animation);
          video.srcObject.getTracks().forEach((track) => track.stop());
          video.remove();
          return result;
        });
        console.log('native-browser media:', JSON.stringify(media));
        assert.ok(
          media.frames > 20 && media.fps >= Math.min(60, media.sourceFps) * 0.75,
          `native video too slow: ${JSON.stringify(media)}`
        );
        assert.ok(
          media.quality < media.frames / 4,
          `excessive native video drops: ${JSON.stringify(media)}`
        );
        // The sidebar can locate silent video and audio players after their
        // conversation pane unmounts, without taking control or capturing frames.
        await page.evaluate(async () => {
          const canvas = document.createElement('canvas');
          canvas.width = 32;
          canvas.height = 32;
          const video = document.createElement('video');
          video.id = 'background-video';
          video.muted = true;
          video.srcObject = canvas.captureStream(1);
          document.body.append(video);
          canvas.getContext('2d').fillRect(0, 0, 32, 32);
          await video.play();
          const context = new window.AudioContext();
          await context.resume();
          const audio = document.createElement('audio');
          audio.id = 'background-audio';
          // A silent media stream verifies playback without making test noise.
          audio.srcObject = context.createMediaStreamDestination().stream;
          document.body.append(audio);
          await audio.play();
          window.mediaTestContext = context;
        });
        await window.webContents.executeJavaScript('window.fixtureUnbind()');
        const background = await provider.navigationInfo(binding);
        assert.deepEqual(background.tabs.find((tab) => tab.active).media, {
          audio: true,
          video: true
        });
        await page.evaluate(async () => {
          for (const player of document.querySelectorAll('audio, video')) {
            player.pause();
            player.srcObject?.getTracks().forEach((track) => track.stop());
            player.remove();
          }
          await window.mediaTestContext.close();
        });
        await new Promise((resolve) => setTimeout(resolve, 1600));
        assert.deepEqual(
          (await provider.navigationInfo(binding)).tabs.find((tab) => tab.active).media,
          { audio: false, video: false }
        );
        // Menus/splitters do not replace or disconnect the guest. Session switches
        // park the existing DOM element, preserving the exact Playwright target.
        await window.webContents.executeJavaScript('window.fixtureUnbind()');
        await window.webContents.executeJavaScript(
          `window.fixtureBind(${JSON.stringify(binding.resourceId)})`
        );
        assert.equal(
          (await contents.debugger.sendCommand('Target.getTargetInfo')).targetInfo.targetId,
          targetInfo.targetId
        );
        assert.equal(
          await window.webContents.executeJavaScript(
            `document.querySelector('[data-native-page="${pageId}"]').getWebContentsId()`
          ),
          guestId
        );
        // Klein installs bindings/init scripts and evaluates form operations on
        // this exact borrowed Page. Exercise those CDP capabilities here.
        const bindingDisposable = await page.exposeBinding(
          'keecoFixture',
          (_source, value) => value + 1
        );
        const initDisposable = await page.addInitScript(() => {
          window.fixtureLoaded = true;
        });
        await page.reload();
        assert.equal(await page.evaluate(() => window.fixtureLoaded), true);
        assert.equal(
          window.webContents.getURL(),
          `http://127.0.0.1:${port}/shell`,
          'guest reload cannot navigate the shell'
        );
        assert.equal(await page.evaluate(() => window.keecoFixture(2)), 3);
        await page.goto(`http://127.0.0.1:${port}/second`);
        await page.goBack();
        assert.equal(page.url(), `http://127.0.0.1:${port}/`);
        assert.equal(window.webContents.getURL(), `http://127.0.0.1:${port}/shell`);
        await bindingDisposable.dispose();
        await initDisposable.dispose();
        // Web clients resize this same guest through the existing provider;
        // the desktop receives native layout, not a second emulated page.
        await provider.resizeViewport(binding, { width: 720, height: 520, deviceScaleFactor: 2 });
        assert.deepEqual(
          await page.evaluate(() => [window.innerWidth, window.innerHeight]),
          [720, 520]
        );
        assert.equal(host.pages().find((entry) => entry.id === pageId).width, 720);
        // AppWeave uses DOM locators and same-origin browser fetch with the page's cookies.
        await page.context().addCookies([{ name: 'fixture', value: 'shared', url: page.url() }]);
        assert.match(await page.evaluate(() => document.cookie), /fixture=shared/);
        assert.equal(await page.evaluate(async () => (await fetch('/')).status), 200);
        await page.locator('input[type=file]').setInputFiles({
          name: 'upload.txt',
          mimeType: 'text/plain',
          buffer: Buffer.from('upload')
        });
        assert.equal(
          await page.locator('input[type=file]').evaluate((input) => input.files[0].name),
          'upload.txt'
        );
        const downloadPromise = page.waitForEvent('download', { timeout: 5000 });
        await page.getByText('Download', { exact: true }).click();
        const download = await downloadPromise;
        assert.equal(download.suggestedFilename(), 'evidence.txt');
        assert.equal(await readFile(await download.path(), 'utf8'), 'shared-page-download');
        // Prove the host gate works before/without Playwright's route hook.
        await page.context().unrouteAll();
        assert.equal(
          await page.evaluate(async (url) => {
            try {
              await fetch(url, { mode: 'no-cors' });
              return 'allowed';
            } catch {
              return 'blocked';
            }
          }, `http://127.0.0.1:${forbiddenPort}/`),
          'blocked'
        );
        assert.equal(forbiddenRequests, 0);
      }
    );
    // Popup selection must update the native presentation, then closing it
    // returns to its opener without destroying the resource.
    let popup;
    await provider.borrowApplicationPage(
      binding,
      async () => {},
      async (page) => {
        const appeared = page.waitForEvent('popup', { timeout: 5000 });
        await page.evaluate(() => {
          window.open('/popup');
        });
        popup = await appeared;
        await popup.waitForLoadState();
      },
      { fence: 1, readOnly: false, allowSameOriginPopups: true }
    );
    await provider.borrowApplicationPage(
      binding,
      async () => {},
      async (page) => {
        assert.equal(page, popup);
        const grant = await provider.nativePresentation(binding, true, Date.now() + 5000);
        assert.equal(
          host.present({ token: grant.token, viewport: { width: 800, height: 600 } }),
          true
        );
        assert.equal(host.pages().filter((entry) => entry.presented).length, 1);
        assert.equal(host.pages().find((entry) => entry.presented).resourceId, binding.resourceId);
        const observer = await provider.nativePresentation(binding, false, Date.now() + 5000);
        assert.equal(
          host.present({ token: observer.token, viewport: { width: 700, height: 500 } }),
          true
        );
        assert.equal(
          host.present({ token: observer.token, viewport: { width: 800, height: 600 } }),
          true
        );
      }
    );
    await popup.close();
    assert.equal((await provider.tabs(binding)).length, 1);
    const other = await open();
    await provider.borrowApplicationPage(
      other,
      async () => {},
      async (page) => {
        assert.equal((await page.context().cookies()).length, 0);
      }
    );
    const old = await provider.nativePresentation(binding, true, Date.now() + 5000);
    await provider.close(binding, 'test_complete');
    assert.equal(host.present({ token: old.token, viewport: { width: 800, height: 600 } }), false);
    console.log(
      'native-browser: same target, human/agent input, revocation, screenshot, cookies, bindings, init scripts, upload, download, popups, isolation passed'
    );
  } catch (error) {
    console.error(error);
    code = 1;
  }
  await provider.dispose();
  await host.dispose();
  window.destroy();
  await new Promise((resolve) => server.close(resolve));
  await new Promise((resolve) => forbidden.close(resolve));
  app.exit(code);
})();
