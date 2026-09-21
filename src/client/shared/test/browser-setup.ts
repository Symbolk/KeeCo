import { vi } from 'vitest';

vi.mock('lottie-web', () => ({
  default: {
    loadAnimation: () => ({
      addEventListener() {},
      destroy() {},
      pause() {},
      play() {},
      removeEventListener() {},
      stop() {}
    })
  }
}));

if (typeof globalThis.ResizeObserver === 'undefined') {
  globalThis.ResizeObserver = class ResizeObserver {
    observe() {}

    unobserve() {}

    disconnect() {}
  };
}

if (typeof window !== 'undefined' && typeof window.matchMedia !== 'function') {
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: (query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener() {},
      removeEventListener() {},
      addListener() {},
      removeListener() {},
      dispatchEvent: () => false
    })
  });
}
