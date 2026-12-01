/** The same Office service, Cordis plugin and authorization adapters; host facilities are injected. */
export * from '@keeco/office/portable';
export * from './plugin-core.js';
export {
  firstPartyOfficeAuthorizer,
  isOfficeOperation,
  OFFICE_DEPLOYMENT_INSTALLATION,
  officeAttachmentsFromDocumentHost
} from './executor.js';

export { officeOperationActivities } from './session-activity.js';
export {
  createSqliteOfficeUseTool,
  createSqliteOfficeUseAuthorizer
} from './session-tool-sqlite.js';
export { authorizeOfficeUse } from './session-tool.js';
export { verifySessionDocumentReferences } from './document-reference.js';
export { OFFICE_USE_CAPABILITY } from '@keeco/office/task-policy';
