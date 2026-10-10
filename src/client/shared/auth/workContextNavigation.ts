/** Every mounted composer saves its own scope before the authentication cookie changes. */
export const BEFORE_WORK_CONTEXT_CHANGE = 'keeco-before-work-context-change';
export function prepareWorkContextChange(): boolean {
  return window.dispatchEvent(new Event(BEFORE_WORK_CONTEXT_CHANGE, { cancelable: true }));
}
export function enterPersonalWorkspace(): void {
  // A full bootstrap drops old-context queries, subscriptions and composer state.
  // Persisted drafts remain under their original user and scope keys.
  window.location.assign('/session');
}
