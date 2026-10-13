import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { DesktopWindowProvider } from './DesktopWindowContext';
import { WindowToolbar } from './WindowToolbar';

afterEach(cleanup);
function Actions({ compact = false }: { compact?: boolean }) {
  const [count, setCount] = useState(0);
  return (
    <WindowToolbar disabled={compact} as="header" className="resource-toolbar">
      <strong>页面标题</strong>
      <button onClick={() => setCount(count + 1)}>操作 {count}</button>
    </WindowToolbar>
  );
}
describe('WindowToolbar', () => {
  it('preserves standalone headers', () => {
    const { container } = render(<Actions />);
    expect(container.querySelector('header.resource-toolbar')).toBeTruthy();
    expect(container.querySelector('.window-toolbar')).toBeNull();
  });
  it('portals live actions to the host while leaving compact widgets inline', () => {
    const host = document.createElement('div');
    document.body.append(host);
    const value = {
      embedded: true,
      titlebarElement: host,
      setCloseWarning: () => {},
      preservesDestination: () => false
    };
    const { container, rerender, unmount } = render(
      <DesktopWindowProvider value={value}>
        <Actions />
      </DesktopWindowProvider>
    );
    expect(container.querySelector('header')).toBeNull();
    expect(host.querySelector('.window-toolbar')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '操作 0' }));
    expect(host.textContent).toContain('操作 1');
    rerender(
      <DesktopWindowProvider value={value}>
        <Actions compact />
      </DesktopWindowProvider>
    );
    expect(host.childElementCount).toBe(0);
    expect(container.querySelector('header.resource-toolbar')).toBeTruthy();
    unmount();
    host.remove();
  });
});
