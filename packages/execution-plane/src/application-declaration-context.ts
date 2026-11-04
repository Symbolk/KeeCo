/** Host-provided async scope. Never emulate it with one global current request. */
export interface DeclarationContext<T> {
  getStore(): T | undefined;
  run<R>(value: T, task: () => R): R;
}
export type DeclarationContextFactory = <T>() => DeclarationContext<T>;

/** Plain application declarations need no implicit scope. Source-dependent reads require a real adapter. */
export const unavailableDeclarationContext: DeclarationContextFactory = <T>() => ({
  getStore: (): T | undefined => undefined,
  run() {
    throw new Error('application_async_source_context_unavailable');
  }
});
