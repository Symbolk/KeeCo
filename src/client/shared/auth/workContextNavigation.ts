/** Every mounted composer saves its own scope before the authentication cookie changes. */
export const BEFORE_WORK_CONTEXT_CHANGE = 'keeco-before-work-context-change';
export function prepareWorkContextChange(): boolean {
  return window.dispatchEvent(new Event(BEFORE_WORK_CONTEXT_CHANGE, { cancelable: true }));
}
