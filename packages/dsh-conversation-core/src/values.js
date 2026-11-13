// MIT © 2026 DeepSeek. Generated from pinned upstream; see PROVENANCE.md.
/**
 * Mark an unreachable closed-union branch.
 * @param value - impossible value; an unhandled typed variant fails at the call site.
 * @param context - optional switch-site label included in the failure message.
 * @returns never; a runtime value that escaped its type always throws.
 */
export function assertNever(value, context) {
    const rendered = JSON.stringify(value) ?? String(value);
    throw new Error(`unreachable variant${context ? ` in ${context}` : ''}: ${rendered}`);
}
