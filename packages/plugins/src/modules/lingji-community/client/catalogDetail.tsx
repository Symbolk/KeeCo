import type { CatalogDetailProvider } from '@keeco/shared/pluginUI/catalogDetail';
import { CommunityHome } from '@keeco/plugins/lingji-community/client';

export const communityCatalogDetail: CatalogDetailProvider = ({ pkg }) => {
  if ((pkg.hostKey ?? pkg.builtin) === 'lingji-community')
    return { accountLayout: true, body: <CommunityHome /> };
};
