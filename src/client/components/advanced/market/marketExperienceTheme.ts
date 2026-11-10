import type { ThemeConfig } from '@keeco/components/basic';
import './collaborationTheme.css';

/**
 * Collaboration controls keep local radii and portal scoping.
 * Color tokens inherit the app ConfigProvider so there is only one palette.
 */
export const marketExperienceTheme: ThemeConfig = {
  // Ant Design carries this scope onto portals, including nested menus and confirmations.
  cssVar: { key: 'collaboration-theme' },
  token: {
    borderRadius: 10,
    borderRadiusLG: 18
  },
  components: {
    Button: {
      fontWeight: 500,
      primaryShadow: 'none',
      defaultShadow: 'none',
      dangerShadow: 'none'
    },
    Modal: { borderRadiusLG: 20, titleFontSize: 18 }
  }
};
