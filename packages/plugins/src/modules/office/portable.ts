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
