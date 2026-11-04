/** A sealed tool/module cannot be reconstructed; retrying the same binding cannot repair it. */
export class SessionPluginBindingError extends Error {
  constructor(readonly code: string) {
    super(code);
    this.name = 'SessionPluginBindingError';
  }
}
