import type { CatalogDetailProvider } from '@keeco/shared/pluginUI/catalogDetail';
import { interfaceCopy as copy } from '@keeco/shared/interfaceCopy';
import { PluginSurface } from '@keeco/components/advanced/PluginSurface';
import { Button } from '@keeco/components/basic';
import { useHref, useLinkClickHandler, useLocation } from 'react-router-dom';

function TemplateLibrary({ href, active }: { href: string; active: boolean }) {
  const location = useLocation();
  const to = useHref(href);
  const openLibrary = useLinkClickHandler(href, {
    state: { officePluginReturn: location.pathname + location.search }
  });
  return active ? (
    <>
      <Button href={to} onClick={openLibrary} variant="outlined">
        {copy('打开模板库')}
      </Button>
      <PluginSurface slot="plugin.detail" id="office-template-preview" />
    </>
  ) : (
    <p>{copy('启用 KeeCo-Office 后可打开模板库。')}</p>
  );
}
export const officeCatalogDetail: CatalogDetailProvider = ({ pkg, active }) => {
  if ((pkg.hostKey ?? pkg.builtin) !== 'documents' || !pkg.contents) return;
  const { templateLibrary } = pkg.contents;
  return {
    leadingSections: [
      ...(templateLibrary
        ? [
            {
              key: 'templates',
              label: copy('模板库'),
              children: <TemplateLibrary href={templateLibrary} active={active} />
            }
          ]
        : [])
    ]
  };
};
