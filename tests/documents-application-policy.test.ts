import { expect, it } from 'vitest';
import { OPERATIONS } from '@keeco/office';
import {
  applicationDomain,
  applicationPolicyCapability
} from '../packages/execution-plane/src/application-permission-port.js';
it('routes every original Office operation into the document application authority', () => {
  for (const operation of OPERATIONS)
    expect(applicationDomain(`office.${operation}`)).toBe('documents');
  expect(applicationDomain('session.office')).toBe('documents');
  expect(applicationDomain('office.unrecognized')).toBeUndefined();
});
it('distinguishes read, content change, review, export and template settings on the original Session tool', () => {
  const policy = applicationPolicyCapability as (
    id: string,
    args: Record<string, unknown>
  ) => string;
  expect(
    policy('session.office', { operation: 'inspect', arguments: { documentId: 'original' } })
  ).toBe('documents.read');
  expect(
    policy('session.office', { operation: 'transact', arguments: { documentId: 'original' } })
  ).toBe('documents.edit');
  expect(
    policy('session.office', { operation: 'confirm', arguments: { documentId: 'original' } })
  ).toBe('documents.review');
  expect(
    policy('session.office', { operation: 'export', arguments: { documentId: 'original' } })
  ).toBe('documents.export');
  expect(
    policy('session.office', { operation: 'setdefaults', arguments: { themeId: 'original' } })
  ).toBe('documents.defaults');
  expect(policy('session.office', { operation: 'unrecognized' })).toBe('session.office');
});
