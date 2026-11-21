import type { CatalogDetailProvider } from '@keeco/shared/pluginUI/catalogDetail';
import { interfaceCopy as copy } from '@keeco/shared/interfaceCopy';
import { officeActions } from './officeActions';
import { PluginSurface } from '@keeco/components/advanced/PluginSurface';
import { Link, useLocation } from 'react-router-dom';

function TemplateLibrary({ href, active }: { href: string; active: boolean }) {
  const location = useLocation();
  return active ? (
    <>
      <PluginSurface slot="plugin.detail" id="office-template-preview" />
      <Link to={href} state={{ officePluginReturn: location.pathname + location.search }}>
        {copy('打开模板库')}
      </Link>
    </>
  ) : (
    <p>{copy('启用 KeeCo-Office 后可打开模板库。')}</p>
  );
}
export const officeCatalogDetail: CatalogDetailProvider = ({ pkg, active }) => {
  if ((pkg.hostKey ?? pkg.builtin) !== 'documents' || !pkg.contents) return;
  const { templateLibrary, tools } = pkg.contents;
  return {
    sections: [
      ...(templateLibrary
        ? [
            {
              key: 'templates',
              label: copy('模板库'),
              children: <TemplateLibrary href={templateLibrary} active={active} />
            }
          ]
        : []),
      ...(tools.length
        ? [
            {
              key: 'tools',
              label: copy('内置 MCP 工具（{{count}}）', { count: tools.length }),
              children: (
                <ul className="plugin-tool-list">
                  {tools.map((op) => (
                    <li key={op}>
                      {officeActions[op] ? copy(officeActions[op]!) : op} <code>office.{op}</code>
                    </li>
                  ))}
                </ul>
              )
            }
          ]
        : [])
    ]
  };
};
