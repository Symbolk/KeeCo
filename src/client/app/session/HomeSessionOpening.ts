import { createContext } from 'react';

/** The workspace keeps the outgoing conversation visible until the new one can render. */
export const HomeSessionOpeningContext = createContext<{
  begin: (sessionId: string, text: string) => void;
  complete: (sessionId: string) => void;
} | null>(null);
