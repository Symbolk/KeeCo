import { createContext, type ComponentType } from 'react';

export const OfficePreviewContext = createContext<ComponentType<{
  bytes: Uint8Array;
  format: 'docx' | 'pptx' | 'xlsx';
  onFailure: (message: string) => void;
}> | null>(null);
