import { DataSettings } from './DataSettings';
import { interfaceCopy } from '@keeco/shared/interfaceCopy';
import type { ProductDisplayProvider } from '@keeco/shared/pluginUI/catalogDetail';
import { dataProductIdentity } from './productIdentity';
export const dataProductDetail: ProductDisplayProvider = (product) => {
  if (dataProductIdentity(product))
    return {
      sections: [{ key: 'data-settings', label: interfaceCopy('设置'), children: <DataSettings /> }]
    };
};
