/** Non-secret locator of one admitted native dispatch. It is not a grant:
 * resource boundaries must verify the original writer fence against the ledger. */
export interface NativeToolDispatchReference {
  readonly kind: 'native-tool';
  readonly runId: string;
  readonly runtimeSessionId: string;
  readonly writerFence: string;
  readonly callId: string;
  readonly attemptId: string;
  readonly generation: number;
  readonly bindingDigest: string;
}

/** Original writer reference before dispatch intent exists. This cannot authorize
 * a connector effect; the later admitted dispatch has a separate reference. */
export interface NativeToolPreparationReference {
  readonly kind: 'native-tool-preparation';
  readonly runId: string;
  readonly runtimeSessionId: string;
  readonly writerFence: string;
  readonly callId: string;
  readonly generation: number;
  readonly bindingDigest: string;
}
