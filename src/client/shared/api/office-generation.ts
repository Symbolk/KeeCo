import type { DocumentFormat } from '@keeco/shared/api/types/office';

export interface OfficeGenerationStep {
  key: string;
  label: string;
  detail: string;
  completed: boolean;
  durationMs?: number | undefined;
}
export interface OfficeGenerationPage {
  title: string;
  purpose: string;
  layout?: string | undefined;
  templateSlideId?: string | undefined;
  templateSheetId?: string | undefined;
  templateSheetName?: string | undefined;
  templatePage?: number | undefined;
  status: 'pending' | 'completed';
  version?: number | undefined;
  slideId?: string | undefined;
  blockId?: string | undefined;
  sheetId?: string | undefined;
  steps?: OfficeGenerationStep[] | undefined;
}
export interface OfficeGeneration {
  id: string;
  title: string;
  format: DocumentFormat;
  status: 'planned' | 'generating' | 'completed';
  completedPages: number;
  designMode?: 'preserveTemplate' | 'newTheme' | undefined;
  theme?: string | undefined;
  templateName?: string | undefined;
  replaceExisting?: boolean;
  sourceSlideIds?: string[] | undefined;
  pages: OfficeGenerationPage[];
}
