import { expect, it } from 'vitest';
import { installRealmStandardFacilities } from '../apps/mobile/host/realm-standard.js';

// Standard-library only. No model, gateway, network or native execution is substituted.
it('clones shared views, collection cycles and sparse records, and detaches aborted compositions', () => {
  const names = [
    'setTimeout',
    'clearTimeout',
    'setInterval',
    'clearInterval',
    'TextDecoder',
    'FormData',
    'structuredClone',
    'AbortController',
    'AbortSignal',
    'ReadableStream',
    'Response',
    'fetch'
  ] as const;
  const saved = names.map(
    (name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const
  );
  const unused = (): never => {
    throw new Error('unexpected native facility call');
  };
  const handle = installRealmStandardFacilities({
    http: { open: unused, read: unused, cancel: unused },
    timers: { start: unused, clear: unused },
    async: { setSink() {} }
  });
  try {
    const buffer = new ArrayBuffer(24);
    const bytes = new Uint8Array(buffer, 4, 8);
    bytes[2] = 37;
    const record = {
      buffer,
      bytes,
      view: new DataView(buffer, 8, 4),
      map: new Map(),
      set: new Set(),
      sparse: new Array(3),
      count: 3n
    };
    record.map.set(record, record.set);
    record.set.add(record);
    record.sparse[2] = record;
    const copy = structuredClone(record);
    expect(copy.buffer).not.toBe(buffer);
    expect(copy.bytes.buffer).toBe(copy.buffer);
    expect(copy.view.buffer).toBe(copy.buffer);
    expect(copy.bytes[2]).toBe(37);
    expect(copy.map.get(copy)).toBe(copy.set);
    expect(copy.set.has(copy)).toBe(true);
    expect(0 in copy.sparse).toBe(false);
    expect(copy.sparse[2]).toBe(copy);
    expect(copy.count).toBe(3n);
    expect(() => structuredClone(() => {})).toThrow();
    const live = new AbortController(),
      stopped = new AbortController();
    let listeners = 0;
    const add = live.signal.addEventListener.bind(live.signal),
      remove = live.signal.removeEventListener.bind(live.signal);
    live.signal.addEventListener = (...args: Parameters<typeof add>) => {
      listeners++;
      add(...args);
    };
    live.signal.removeEventListener = (...args: Parameters<typeof remove>) => {
      listeners--;
      remove(...args);
    };
    stopped.abort('stopped');
    expect(AbortSignal.any([live.signal, stopped.signal]).reason).toBe('stopped');
    expect(listeners).toBe(0);
    expect(() => AbortSignal.any([live.signal, {} as AbortSignal])).toThrow();
    expect(listeners).toBe(0);
  } finally {
    handle.dispose();
    for (const [name, descriptor] of saved) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else Reflect.deleteProperty(globalThis, name);
    }
  }
});
