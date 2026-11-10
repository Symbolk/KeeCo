/** First-party HTTPS bearer connector. Credentials never enter tool arguments. */
export {
  createHttpRequestConnectorPlugin,
  createHttpRequestConnector,
  HTTP_REQUEST_CONNECTOR_ID,
  type HttpRequestConnectorOptions
} from '@keeco/connections';
