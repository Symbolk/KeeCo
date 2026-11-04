/** External connection registry, lifecycle and trusted dispatch. */
export * from '@keeco/connections';

/** UI presence follows this exact Loader service, including disposal and replacement. */
export const connectionsProjection = {
  key: 'keeco.connections',
  version: '0.1.0',
  uiService: 'connections'
} as const;
