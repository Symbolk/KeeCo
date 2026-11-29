import { expect, it } from 'vitest';
import {
  readConnectionCode,
  enterpriseInvitationUrl,
  desktopConnectionLink,
  readDesktopConnectionLink,
  deviceConnectionCard,
  serviceConnectionCard
} from '@keeco/contracts';
const encode = (value: unknown) =>
  btoa(JSON.stringify(value)).replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
const account = (origin = 'https://company.example') =>
  `keeco-connect:${encode({ version: 1, origin, code: 'secret' })}`;
export const peerCode = encode({
  version: 1,
  invitationId: '019f5aa0-1234-7000-8000-123456789abc',
  deviceId: '019f5aa0-1234-7000-8000-123456789abd',
  secret: 'x'.repeat(43),
  certificate: 'c'.repeat(220),
  endpoint: 'https://192.168.1.2:9000',
  expiresAt: '2030-01-01T00:00:00.000Z',
  label: 'Work PC'
});
it('classifies existing account and peer formats without granting or changing their codes', () => {
  expect(readConnectionCode(account())).toEqual({
    kind: 'account',
    code: account(),
    origin: 'https://company.example'
  });
  expect(readConnectionCode(peerCode)).toMatchObject({
    kind: 'device',
    code: peerCode,
    label: 'Work PC'
  });
  expect(readConnectionCode(`keeco-peer:${peerCode}`)).toEqual(readConnectionCode(peerCode));
});
it('round trips an enterprise invitation in a fragment, not the server query', () => {
  const link = enterpriseInvitationUrl('https://company.example', 'ABCD-EFGH-JKMN');
  expect(new URL(link).search).toBe('');
  expect(readConnectionCode(link)).toEqual({
    kind: 'enterprise',
    origin: 'https://company.example',
    code: 'ABCD-EFGH-JKMN'
  });
});
it('accepts only an HTTPS service origin in desktop launch links', () => {
  const origin = 'https://company.example';
  const link = desktopConnectionLink(origin);
  expect(readDesktopConnectionLink(link)).toBe(origin);
  expect([...new URL(link).searchParams.keys()]).toEqual(['origin']);
  expect(readDesktopConnectionLink(link + '&code=unrelated')).toBeUndefined();
  expect(readDesktopConnectionLink(link + '&origin=https://different.example')).toBeUndefined();
  expect(readDesktopConnectionLink(link + '#fragment')).toBeUndefined();
  expect(readDesktopConnectionLink(link.replace('://connect?', '://other?'))).toBeUndefined();
  expect(
    readDesktopConnectionLink('keeco-device://connect?origin=http://company.example')
  ).toBeUndefined();
});
it.each([
  'http://company.example',
  'https://user:password@company.example',
  'https://company.example/path',
  'https://company.example?token=secret',
  'javascript:alert(1)'
])('refuses unsafe service origin %s', (origin) => {
  expect(() => readConnectionCode(account(origin))).toThrow();
});
it.each([
  'https://company.example/other#enterprise=ABCD',
  'https://company.example/device/authorize#enterprise=ABCD&enterprise=EFGH',
  'https://company.example/device/authorize#enterprise=ABCD&redirect=https://evil.example',
  'unrelated QR',
  'x'.repeat(16001),
  'keeco-connect:%%%'
])('refuses malformed or unrelated scanned content', (value) => {
  expect(() => readConnectionCode(value)).toThrow();
});

it('carries only an existing peer invitation and an optional safe service locator', () => {
  expect(
    readConnectionCode(deviceConnectionCard(peerCode, 'https://company.example'))
  ).toMatchObject({ kind: 'device', code: peerCode, serviceOrigin: 'https://company.example' });
  expect(readConnectionCode(serviceConnectionCard('https://company.example'))).toEqual({
    kind: 'service',
    origin: 'https://company.example'
  });
  expect(() => deviceConnectionCard(account(), 'https://company.example')).toThrow();
  expect(() => deviceConnectionCard(peerCode, 'https://user:password@company.example')).toThrow();
  expect(() =>
    readConnectionCode(
      'keeco-card:' + JSON.stringify({ version: 1, device: deviceConnectionCard(peerCode) })
    )
  ).toThrow();
  expect(() => readConnectionCode('keeco-service:javascript:alert(1)')).toThrow();
});
