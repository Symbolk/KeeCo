export {
  OfficeError,
  PROTOCOL_VERSION,
  KERNEL_VERSION,
  G0_CAPABILITIES,
  fidelityStatus
} from './protocol.js';
export type {
  CommandBatch,
  CommandReceipt,
  DocumentCommand,
  FidelityCertificate
} from './protocol.js';
export {
  openDocument,
  inspectDocument,
  exportUnmodified,
  applyCommands,
  verifyUnmodifiedExport
} from './document.js';
export type { InspectView } from './document.js';
export { zipFromParts, parseZip, readPartBytes, writeZip, replaceZipParts } from './zip.js';
export {
  parseXml,
  walkElements,
  directChildren,
  attr,
  applyBytePatches,
  escapeXmlText
} from './xml.js';
export type { XmlElement, XmlNode } from './xml.js';
export type { KernelHost } from './host.js';
export { layoutOverflow } from './model.js';
export { createPresentation } from './create.js';
export { composeDeck, composePageBody } from './compose.js';
export type { DeckPlan, SlideSpec } from './compose.js';
export { diagnoseLayout } from './layout.js';
export { displayList, renderSvg } from './render.js';
export { COMMAND_REGISTRY } from './protocol.js';
export { DECK_THEMES, SLIDE_LAYOUTS } from './templates.js';
export { standardizeCommands } from './standardize-commands.js';
export type { DeckTheme, SlideLayout } from './templates.js';
