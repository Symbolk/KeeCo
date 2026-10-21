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
  return useContext(Catalog);
}

export function useReservedComposerCommands() {
  return useContext(ReservedCommands);
}
