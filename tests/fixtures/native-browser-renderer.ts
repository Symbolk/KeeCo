import {
  bindNativeBrowser,
  mountNativeBrowserPool
} from '../../src/client/shared/host/nativeBrowserPool';

const surface = document.querySelector<HTMLElement>('#surface')!;
mountNativeBrowserPool(document.querySelector<HTMLElement>('#pool')!);
let release: (() => void) | undefined;
Object.assign(window, {
  fixtureBind: (resourceId: string) => {
    release?.();
    const binding = bindNativeBrowser(resourceId, surface, (page) => {
      surface.dataset.ready = String(!!page);
    });
    const control = document.createElement('button');
    control.textContent = 'Hand back';
    control.id = 'handoff';
    Object.assign(control.style, {
      position: 'absolute',
      right: '12px',
      top: '12px',
      pointerEvents: 'auto'
    });
    control.onclick = () => {
      surface.dataset.handoff = 'true';
    };
    binding.overlay.replaceChildren(control);
    release = binding.release;
  },
  fixtureUnbind: () => {
    release?.();
    release = undefined;
  }
});
