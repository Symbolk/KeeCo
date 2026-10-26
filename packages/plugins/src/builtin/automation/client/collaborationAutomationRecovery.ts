export interface AutomationReview {
  candidate: string;
  idempotencyKey: string;
  tenantId: string;
  userId: string;
  collaborationId: string;
}

export function automationSubmissionPrefix(tenantId: string, userId: string): string {
  return ['automation-confirmation-v1', tenantId, userId].map(encodeURIComponent).join(':') + ':';
}

/** Recover a submitted form after reload without dispatching any operation. */
export function pendingAutomationReview(
  tenantId: string,
  userId: string,
  collaborationId: string
): AutomationReview | undefined {
  const prefix = automationSubmissionPrefix(tenantId, userId);
  for (let index = 0; index < localStorage.length; index += 1) {
    const key = localStorage.key(index);
    if (!key?.startsWith(prefix)) continue;
    try {
      const value = JSON.parse(localStorage.getItem(key) ?? 'null');
      if (
        value?.version !== 1 ||
        value.task ||
        value.collaborationId !== collaborationId ||
        typeof value.request?.idempotencyKey !== 'string' ||
        typeof value.form?.prompt !== 'string' ||
        key !== prefix + encodeURIComponent(value.request.idempotencyKey)
      )
        continue;
      return {
        tenantId,
        userId,
        collaborationId,
        candidate: value.form.prompt,
        idempotencyKey: value.request.idempotencyKey
      };
    } catch {
      /* A malformed record is handled when its source is reopened. */
    }
  }
  return undefined;
}
