import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { DesktopWindowProvider } from '@keeco/components/advanced/DesktopWindowContext';
import { MarketDetailBack } from './MarketDetailBack';
function Location() {
  const location = useLocation();
  return (
    <output>
      {location.pathname}
      {location.search}
    </output>
  );
}
afterEach(cleanup);
describe('market detail window navigation', () => {
  it('places an icon-only return action in the window and restores the originating capability tab', () => {
    const host = document.createElement('div');
    document.body.append(host);
    const fallback = vi.fn();
    const { unmount } = render(
      <MemoryRouter
        initialEntries={[
          {
            pathname: '/market/skill',
            state: {
              marketReturnTo: {
                pathname: '/market/agents/detail',
                search: '?id=agent&tab=capabilities'
              }
            }
          }
        ]}
      >
        <DesktopWindowProvider
          value={{
            embedded: true,
            titlebarElement: host,
            setCloseWarning: () => {},
            preservesDestination: () => true
          }}
        >
          <MarketDetailBack onBack={fallback} />
        </DesktopWindowProvider>
        <Location />
      </MemoryRouter>
    );
    const back = screen.getByRole('button', { name: '返回上一详情' });
    expect(host.contains(back)).toBe(true);
    expect(back.textContent).toBe('');
    fireEvent.click(back);
    expect(screen.getByRole('status').textContent).toBe(
      '/market/agents/detail?id=agent&tab=capabilities'
    );
    expect(fallback).not.toHaveBeenCalled();
    unmount();
    host.remove();
  });
  it('falls back to its directory when opened directly', () => {
    const fallback = vi.fn();
    render(
      <MemoryRouter>
        <MarketDetailBack onBack={fallback} label="返回技能集市" />
      </MemoryRouter>
    );
    fireEvent.click(screen.getByRole('button', { name: '返回技能集市' }));
    expect(fallback).toHaveBeenCalledOnce();
  });
});
