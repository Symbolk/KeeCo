import { useLocation, useNavigate } from 'react-router-dom';
import { Button } from '@keeco/components/basic';
import { PluginSurface } from '@keeco/components/advanced/PluginSurface';
import { ProPageContainer } from '@keeco/components/advanced/ProPageContainer';
import { interfaceCopy as copy } from '@keeco/shared/interfaceCopy';
export function officeMarketRoute(location: { pathname: string }, params: URLSearchParams) {
  if (location.pathname === '/market/templates' || params.get('section') === 'templates')
    return <TemplateMarketPage params={params} />;
  return null;
}
function TemplateMarketPage({ params }: { params: URLSearchParams }) {
  const location = useLocation();
  const navigate = useNavigate();
  const back = location.state?.officePluginReturn;
  const fromPlugin = typeof back === 'string' && /^\/market\/plugins(?:\?|$)/.test(back);
  return (
    <ProPageContainer
      className="application-store"
      scrollable
      title={params.get('id') ? false : copy(params.get('panel') === 'brands' ? '品牌' : '模板')}
    >
      {!params.get('id') && (
        <Button onClick={() => navigate(fromPlugin ? back : '/market/plugins')}>
          {copy(fromPlugin ? '返回插件详情' : '返回插件目录')}
        </Button>
      )}
      <PluginSurface slot="market.section" id="templates" />
    </ProPageContainer>
  );
}
