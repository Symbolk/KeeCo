#!/usr/bin/env node
// Real Electron notification adapter; no business database or daily host state.
import { build } from 'esbuild';
import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { electronBinary } from '../lib/electron-binary.mjs';

const root = await mkdtemp(join(tmpdir(), 'keeco-companion-native-'));
const evidence = resolve('.local/companion-system-native');
const report = { isolated: true, packaged: false, passed: false, cleaned: false };
try {
  await build({
    stdin: {
      contents: `
        import { app, Notification } from 'electron';
        import { newEntityId } from '@keeco/ids';
        import { CompanionSystemNotifications } from ${JSON.stringify(resolve('apps/desktop/src/companion-notifications.ts'))};
        app.setPath('userData', process.argv[2]);
        app.setName('KeeCo 通知验收');
        app.whenReady().then(async () => {
          const host = new CompanionSystemNotifications({
            supported: () => Notification.isSupported(),
            create: options => new Notification(options),
            open: () => {}
          });
          const batch = { accountId: newEntityId(), notifications: [{
            id: newEntityId(), sessionId: newEntityId(), questionId: null, announce: true
          }] };
          try {
            let receipt = host.sync(batch);
            for (let i = 0; i < 17 && receipt.supported && !receipt.shown.length && !receipt.failed.length; i++) {
              await new Promise(resolve => setTimeout(resolve, 1000));
              receipt = host.sync(batch);
            }
            console.log('NATIVE_RECEIPT ' + JSON.stringify({
              supported: receipt.supported, shown: receipt.shown.length, failed: receipt.failed.length
            }));
          } finally { host.dispose(); app.quit(); }
        });`,
      resolveDir: process.cwd(),
      loader: 'ts'
    },
    bundle: true,
    platform: 'node',
    format: 'cjs',
    external: ['electron'],
    outfile: join(root, 'main.cjs')
  });
  const child = spawn(electronBinary(), [join(root, 'main.cjs'), join(root, 'profile')], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '', NODE_OPTIONS: '' },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  let output = '';
  child.stdout.on('data', (chunk) => {
    output += chunk.toString();
  });
  child.stderr.on('data', () => {});
  const timeout = setTimeout(() => child.kill('SIGTERM'), 30_000);
  try {
    report.exitCode = await new Promise((resolve, reject) => {
      child.once('exit', resolve);
      child.once('error', reject);
    });
  } finally {
    clearTimeout(timeout);
  }
  const receipt = output.split('\n').find((line) => line.startsWith('NATIVE_RECEIPT '));
  if (receipt) report.receipt = JSON.parse(receipt.slice('NATIVE_RECEIPT '.length));
  report.passed = report.exitCode === 0 && report.receipt?.shown === 1;
  if (!report.passed) process.exitCode = 1;
} finally {
  await rm(root, { recursive: true, force: true });
  report.cleaned = true;
  await mkdir(evidence, { recursive: true });
  await writeFile(join(evidence, 'report.json'), JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify(report));
}
