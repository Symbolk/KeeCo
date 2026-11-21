import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { capabilityMarks } from '@keeco/shared/assets/logos/capabilities';
import { PluginAvatar } from './PluginVisual';

afterEach(cleanup);

describe('PluginAvatar', () => {
  it('falls back to the default plugin icon when a supplied image fails, and tries an updated image', () => {
    const plugin = {
      name: 'Office',
      category: 'office',
      contract: 'harness.tool.v1',
      icon: '/office.png'
    };
    const { container, rerender } = render(<PluginAvatar plugin={plugin} />);
    const image = container.querySelector('img')!;
    expect(image.getAttribute('src')).toBe('/office.png');
    fireEvent.error(image);
    expect(container.querySelector('img')?.getAttribute('src')).toBe(capabilityMarks.plugin);
    rerender(<PluginAvatar plugin={{ ...plugin, icon: '/office-new.png' }} />);
    expect(container.querySelector('img')?.getAttribute('src')).toBe('/office-new.png');
  });

  it.each(['javascript:alert(1)', 'search', ''])(
    'uses the default plugin icon for a non-image icon value %s',
    (icon) => {
      const { container } = render(
        <PluginAvatar plugin={{ name: 'Search', icon, category: 'search' }} />
      );
      expect(container.querySelector('img')?.getAttribute('src')).toBe(capabilityMarks.plugin);
    }
  );
});
