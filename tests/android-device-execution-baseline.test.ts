import { expect, it } from 'vitest';
// Protocol/validation tests only; these do not measure a device.
import {
  validateIsolation,
  performanceGate
} from '../scripts/acceptance/android-device-execution.mjs';

const marker = {
  caseId: 'step1',
  packageName: 'ac.cn.tlaic.keeco.acceptance',
  serial: 'test-serial',
  dedicatedDevice: true,
  dataDirectory: 'files/acceptance/step1/data',
  attachmentDirectory: 'files/acceptance/step1/attachments'
};
it('requires a test-only APK and matching on-device isolation evidence', () => {
  expect(() =>
    validateIsolation(marker, marker, 'pkgFlags=[ DEBUGGABLE TEST_ONLY ]')
  ).not.toThrow();
  for (const invalid of [
    { ...marker, dedicatedDevice: false },
    { ...marker, packageName: 'ac.cn.tlaic.keeco' },
    { ...marker, serial: 'x; reboot' },
    { ...marker, dataDirectory: '../daily' },
    { ...marker, attachmentDirectory: marker.dataDirectory }
  ])
    expect(() => validateIsolation(invalid, marker, 'DEBUGGABLE TEST_ONLY')).toThrow();
  expect(() =>
    validateIsolation(marker, { ...marker, caseId: 'daily' }, 'DEBUGGABLE TEST_ONLY')
  ).toThrow();
  expect(() => validateIsolation(marker, marker, 'DEBUGGABLE')).toThrow();
});
it('never treats missing baselines, unmeasured samples or unset budgets as a pass', () => {
  expect(performanceGate({ targets: [] }, []).status).toBe('unmeasured');
  expect(performanceGate({ targets: [{ p95: null }] }, [{ p95: 1 }]).status).not.toBe('passed');
});
it('accepts the actual private paths attested by the dedicated Shizuku test package only', () => {
  const actual = {
    ...marker,
    packageName: 'ac.cn.tlaic.keeco.acceptance.shizuku',
    isolationMode: 'private-test-package',
    dataDirectory: 'files/trusted',
    attachmentDirectory: 'files/trusted/keeco-identity.sqlite.attachments'
  };
  expect(() => validateIsolation(actual, actual, 'DEBUGGABLE TEST_ONLY')).not.toThrow();
  for (const invalid of [
    { ...actual, packageName: 'ac.cn.tlaic.keeco.acceptance' },
    { ...actual, attachmentDirectory: 'files/trusted' },
    { ...actual, dataDirectory: '/data/user/0/ac.cn.tlaic.keeco/files/trusted' }
  ])
    expect(() => validateIsolation(invalid, invalid, 'DEBUGGABLE TEST_ONLY')).toThrow();
  expect(() =>
    validateIsolation(actual, { ...actual, isolationMode: undefined }, 'DEBUGGABLE TEST_ONLY')
  ).toThrow();
});
