import type { PluginCatalogTags } from '@keeco/contracts';
import { GlobalTagList } from '@keeco/components/basic';
import { useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { catalogTagLabels } from './pluginLibraryPresentation';

export function PluginMemberTags({ tags }: { tags?: PluginCatalogTags | undefined }) {
  const language = useInterfaceLanguage();
  const labels = tags && catalogTagLabels(tags, language);
  return labels?.length ? <GlobalTagList labels={labels} size="small" /> : null;
}
