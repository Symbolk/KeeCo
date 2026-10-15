import { createContext } from 'react';
import type { OfficeSource, OfficeSession } from './useOfficeSession';
import type { OfficeRequestPreparer } from './officeRequestPreparation';

/** Account-owned document sessions; view IDs and attachment aliases are not owners. */
export interface OfficeSessionRegistry {
  acquire(source: OfficeSource, legacyScope?: string): Promise<string>;
  subscribe(listener: () => void): () => void;
  get(documentId: string): OfficeSession | undefined;
  retainView(documentId: string): () => void;
  viewCount(documentId: string): number;
  preparer(documentId: string): OfficeRequestPreparer | undefined;
}
export const OfficeSessionContext = createContext<OfficeSessionRegistry | null>(null);
