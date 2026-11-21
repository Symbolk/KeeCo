import type {
  ProductDisplayContribution,
  ProductDisplayProvider
} from '@keeco/shared/pluginUI/catalogDetail';
import { dataProductDetail } from '@keeco/plugins/data/client/productDetail';
import { whiteboardProductDetail } from '@keeco/plugins/whiteboard/client/productDetail';

const providers: ProductDisplayProvider[] = [dataProductDetail, whiteboardProductDetail];
export function catalogProductDisplay(
  product: Parameters<ProductDisplayProvider>[0]
): ProductDisplayContribution {
  for (const provide of providers) {
    const display = provide(product);
    if (display) return display;
  }
  return {};
}
