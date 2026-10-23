import { useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { localizedText } from '@keeco/contracts';
import { createContext, useContext, type ReactNode } from 'react';
import type { SessionCommandDefinition } from '@keeco/contracts';

const ReservedCommands = createContext<readonly string[]>([]);
const Catalog = createContext<readonly SessionCommandDefinition[]>([]);
export function ComposerCommandCatalog({
  commands,
  reservedCommands = commands.map((command) => command.command),
  children
}: {
  commands: readonly SessionCommandDefinition[];
  reservedCommands?: readonly string[];
  children: ReactNode;
}) {
  return (
    <ReservedCommands.Provider value={reservedCommands}>
      <Catalog.Provider value={commands}>{children}</Catalog.Provider>
    </ReservedCommands.Provider>
  );
}
export function useComposerCommandCatalog() {
  const language = useInterfaceLanguage();
  return useContext(Catalog).map(command => ({ ...command,
    name: localizedText(command.name, language),
    description: localizedText(command.description, language)
  }));
}

export function useReservedComposerCommands() {
  return useContext(ReservedCommands);
}
