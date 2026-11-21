import type { ComponentProps, ComponentType } from 'react';
import type { OfficeTextEditor, OfficeSheetEditor } from '../OfficeStructuredEditors';
import type { OfficePptEditor } from '../OfficePptEditor';
import type OfficePdfEditor from '../OfficePdfEditor';
import type { OfficeSourceEditor } from '../OfficeSourceEditor';

/** Browser UI contracts only; authority and commands remain owned by the Office service. */
export interface OfficeEditorProps {
  docx: ComponentProps<typeof OfficeTextEditor>;
  xlsx: ComponentProps<typeof OfficeSheetEditor>;
  pptx: ComponentProps<typeof OfficePptEditor>;
  pdf: ComponentProps<typeof OfficePdfEditor>;
  source: ComponentProps<typeof OfficeSourceEditor>;
}
export type OfficeEditorKind = keyof OfficeEditorProps;
export interface OfficeEditorContribution<K extends OfficeEditorKind> {
  /** Code contribution key, not a persisted data entity ID. */
  pluginKey: string;
  version: string;
  contractVersion: 1;
  kind: K;
  load: () => Promise<{ default: ComponentType<OfficeEditorProps[K]> }>;
}
