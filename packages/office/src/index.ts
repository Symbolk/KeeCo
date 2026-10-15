export {
  OfficeService,
  HANDLER_ID,
  OPERATIONS,
  isMutation,
  type OfficeServiceOptions,
  type OfficeInvocationContext,
  type InstallationAuthorizer,
  type InstallationAuthorizationRequest,
  type AttachmentsPort,
  type Operation
} from './service.js';
export {
  OfficeServiceError,
  OfficeArgumentError,
  invalidRequest,
  notFound,
  conflict,
  idempotencyConflict,
  reviewScope,
  operationUnsupported,
  sanitizeDiagnosticMessage,
  type OfficeErrorCode
} from './errors.js';
export {
  FORMATS,
  resolveFormat,
  resolveImportFormat,
  engineForFormat,
  createBlankOfficeDocument,
  isOfficeFormat,
  pptxEngine,
  type OfficeFormat,
  type FormatDescriptor,
  type FormatEngine,
  type EngineResult
} from './formats.js';
export {
  requestDigest,
  parseInvocation,
  isMutation as isMutationFlag,
  type OfficeArguments,
  type ParsedInvocation
} from './arguments.js';
export {
  OFFICE_TOOLS,
  OFFICE_REPLY_GUIDANCE,
  PPTX_INSERT_SLIDE_GUIDANCE,
  SOURCE_EDIT_GUIDANCE,
  XLSX_EDIT_GUIDANCE
} from './tools.js';
export { ComputeHost, type ComputeHostOptions, type ComputeJob } from './worker-host.js';
export {
  canonicalPdfOptions,
  mmToPt,
  type PdfExportOptions,
  type PdfPageRange,
  type PdfMarginsMm
} from './pdf-options.js';
export {
  OfficeHost,
  createOfficePlugin,
  createDocumentOfficePlugin,
  type OfficePluginOptions
} from './plugin.js';
export { attachmentTextFromInspection, type AttachmentTextExtraction } from './attachment-text.js';
export * from './attachment-understanding.js';
export {
  validateImage,
  isPng,
  isJpeg,
  MAX_IMAGE_SIDE,
  MAX_IMAGE_PIXELS,
  ImageValidationError
} from './images.js';
export {
  reviewScopeValid,
  xlsxCellPosition,
  xlsxRangeBounds,
  xlsxScopeContainsCell,
  scopeAuthorizeCommand,
  reviewScopeIntentsCompatible,
  scopesAuthorize,
  scopeCanListProposal,
  coveredScopes,
  type ReviewScope
} from './review-scope.js';
export { scopedOfficeMetadata } from './scoped-view.js';
export {
  readGeneration,
  writeGeneration,
  newGenerationState,
  validateOutline,
  type GenerationState,
  type GenerationPage,
  type GenerationOutline
} from './generation.js';
