/** Native protocol payloads stay outside the language transcript contract. */
export interface NativeModelRequest {
  protocol: string;
  operation?: string;
  body: Record<string, unknown> | FormData;
  signal?: AbortSignal;
  /** Trusted input ownership/version guard; never serialized to the provider. */
  validateInput?: (signal?: AbortSignal) => Promise<void>;
  /** Only protocol version/beta headers; credentials are supplied by the host. */
  headers?: Readonly<Record<string, string>>;
}

export interface NativeModelResult {
  status: number;
  headers: Readonly<Record<string, string>>;
  /** Consumption or cancellation settles metering and releases the upstream request. */
  body: ReadableStream<Uint8Array>;
}

export type NativeModelCall = (input: {
  accountAuthentication?: import('./invocation.js').AccountSessionProof;
  tenantId: string;
  userId: string;
  modelIdentifier: string;
  request: NativeModelRequest;
}) => Promise<NativeModelResult>;

export interface EmbeddingRequest {
  input: string | string[] | number[] | number[][];
  dimensions?: number;
  encodingFormat?: 'float' | 'base64';
  signal?: AbortSignal;
}

export interface EmbeddingResponse {
  model: string;
  data: Array<{ index: number; embedding: number[] | string }>;
  usage?: { inputTokens: number; totalTokens: number };
}

export interface EmbeddingClient {
  embed(request: EmbeddingRequest): Promise<EmbeddingResponse>;
}
