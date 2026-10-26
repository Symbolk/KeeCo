import { runInNewContext } from 'node:vm';
import { expect, it } from 'vitest';
import { snapshotJsonValue } from '../packages/harness/src/runtime/values.js';

it('accepts same-realm and foreign intrinsic records and arrays without changing their JSON', () => {
  const value = { choices: ['complete', 'continue'], nested: { value: null } };
  expect(snapshotJsonValue(value)).toEqual(value);
  expect(
    snapshotJsonValue(
      runInNewContext('({ choices: ["complete", "continue"], nested: { value: null } })')
    )
  ).toEqual(value);
  expect(snapshotJsonValue(Object.assign(Object.create(null), { choices: ['complete'] }))).toEqual({
    choices: ['complete']
  });
});

it('rejects forged prototypes, subclasses, accessors, custom JSON and discarded own data', () => {
  const prototype = Object.create(null);
  const constructor = function Object() {};
  Object.defineProperty(prototype, 'constructor', { value: constructor });
  constructor.prototype = prototype;
  const forged = Object.assign(Object.create(prototype), { value: 1 });
  class CustomArray extends Array<number> {}
  for (const value of [
    forged,
    new CustomArray(1),
    {
      toJSON() {
        return {};
      }
    },
    Object.defineProperty({}, 'value', {
      enumerable: true,
      get() {
        throw new Error('must not run');
      }
    }),
    Object.defineProperty({}, 'hidden', { value: true }),
    { [Symbol('hidden')]: true },
    { missing: undefined }
  ])
    expect(snapshotJsonValue(value)).toBeUndefined();
});

it('preserves JSON prototype-named data without invoking prototype setters', () => {
  const input = JSON.parse(
    '{"__proto__":{"polluted":true},"constructor":{"prototype":{"polluted":true}}}'
  );
  const output = snapshotJsonValue(input) as Record<string, unknown>;
  expect(Object.getPrototypeOf(output)).toBe(Object.prototype);
  expect(Object.hasOwn(output, '__proto__')).toBe(true);
  expect(output).toEqual(input);
  expect(({} as Record<string, unknown>).polluted).toBeUndefined();
});

it('mints new persisted messages as UUID v7 while retaining historical message identities', async () => {
  const { createUserMessage, freezeMessage, MessageId } =
    await import('@keeco/harness/runtime/types');
  const message = createUserMessage({
    content: [{ type: 'text', text: 'test' }],
    source: { kind: 'host-recovery', callId: 'call', requestDigest: 'digest' }
  });
  expect(message.id).toMatch(
    /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u
  );
  const historical = 'msg:00000000-0000-4000-8000-000000000000';
  expect(freezeMessage({ ...message, id: MessageId(historical) }).id).toBe(historical);
});
