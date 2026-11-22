/** Both public tool surfaces enter the same Office source-authority boundary.
 * This is routing only: an unknown Office operation still requires an owner proof. */
export const isOfficeHistoryTool = (tool: string): boolean =>
  tool === 'session.office' || tool.startsWith('office.');
