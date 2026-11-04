// Protocol tests only: these do not execute Android Binder or validate a device.
import { expect, it } from 'vitest';
import { mobileDeviceExecutionPayloads } from '../packages/contracts/src/mobile-device-execution.js';

it('accepts only bounded read-only system/package queries, never caller authority or commands', () => {
  const schema = mobileDeviceExecutionPayloads['device.execution.query'];
  expect(schema.parse({ kind: 'system-info' })).toEqual({ kind: 'system-info' });
  expect(schema.parse({ kind: 'package-info', packages: ['org.example.app'] })).toBeTruthy();
  for (const value of [
    { kind: 'shell', command: 'id' },
    { kind: 'system-info', ownerId: 'forged' },
    { kind: 'package-info', packages: [] },
    { kind: 'package-info', packages: Array(17).fill('org.example.app') },
    { kind: 'package-info', packages: ['org.example.app', 'org.example.app'] },
    { kind: 'package-info', packages: ['org.example.app;id'] },
    { kind: 'package-info', packages: ['org.example.app'], userId: 10 }
  ])
    expect(schema.safeParse(value).success).toBe(false);
});

it('separates explicit OS permission and disconnect intents from query grants', () => {
  for (const name of [
    'device.execution.status',
    'device.execution.permission.request',
    'device.execution.disconnect'
  ] as const) {
    expect(mobileDeviceExecutionPayloads[name].parse({})).toEqual({});
    expect(mobileDeviceExecutionPayloads[name].safeParse({ grant: true }).success).toBe(false);
  }
});

it('validates the native read-only capability descriptor against the shared ABI', async () => {
  const { readFileSync } = await import('node:fs');
  const { deviceExecutionDescriptionSchema } =
    await import('../apps/mobile/src/trusted-device-execution.js');
  const source = readFileSync(
    new URL(
      '../apps/mobile/android/app/src/main/java/ac/cn/tlaic/keeco/trusted/shizuku/KeecoShizukuClient.kt',
      import.meta.url
    ),
    'utf8'
  );
  const capabilities = JSON.parse(source.match(/JSONObject\("""(\{.*?\})"""\)/)![1]!);
  const description = deviceExecutionDescriptionSchema.parse({
    abi: 1,
    backend: 'shizuku-shell',
    incarnation: 'native-test',
    readQueries: true,
    capabilities
  });
  expect(description.capabilities.available).toBe(false);
  expect(description.capabilities.actions).toEqual([]);
});
