import type { CollaborationReferenceItem } from '../collaborationSideItems';

export interface DesignSuiteState {
  collaborationId: string;
  materials: CollaborationReferenceItem[];
}
let state: DesignSuiteState | undefined;
export function setDesignSuiteState(value: DesignSuiteState) {
  state = value;
}
export function getDesignSuiteState() {
  return state;
}
