import { ProductList, type ProductListProps } from '@linkeedeck/plugin-ui';
import './plugin-ui.css';

export {
  ProductCard as CommunityProductCard,
  ProductDetail as CommunityProductDetail
} from '@linkeedeck/plugin-ui';

export function CommunityProductList(props: ProductListProps) {
  return (
    <ProductList
      emptyTitle="暂无可用插件"
      emptyDetail="企业目录还没有上架产品。"
      {...props}
      documents={props.documents.filter((document) => document?.product?.packageKey)}
    />
  );
}
