import {
  appCapabilityDisplaySchema,
  appInvocationReferenceSchema,
  appSessionSnapshotsSchema,
  type AppSessionSnapshot
} from '@keeco/contracts';

/** Extract only presentation from the server's accepted binding. Never read
 * request content, resolve the current catalogue or expose the binding itself. */
export function inputApplicationSnapshots(authorityCeiling: unknown): {
  applications?: AppSessionSnapshot[];
} {
  const ceiling = authorityCeiling as { executionBinding?: { tools?: unknown } } | null;
  const tools = ceiling?.executionBinding?.tools;
  if (!Array.isArray(tools)) return {};
  const rows = new Map<string, AppSessionSnapshot>();
  for (const tool of tools) {
    if (!tool || typeof tool !== 'object' || !tool.application) continue;
    const pin = appInvocationReferenceSchema.parse(tool.application);
    if (pin.kind !== 'invocation' || tool.capability !== `app.${pin.capabilityId}`)
      throw new Error('Invalid application history binding');
    const display = appCapabilityDisplaySchema.parse(tool.applicationDisplay);
    let row = rows.get(pin.installationId);
    if (!row) {
      row = {
        appId: display.appId,
        installationId: pin.installationId,
        versionId: pin.versionId,
        revisionId: pin.revisionId,
        name: display.name,
        version: display.version,
        capabilities: []
      };
      rows.set(pin.installationId, row);
    }
    if (
      row.appId !== display.appId ||
      row.name !== display.name ||
      row.version !== display.version ||
      row.versionId !== pin.versionId ||
      row.revisionId !== pin.revisionId ||
      row.capabilities.some((capability) => capability.id === pin.capabilityId)
    )
      throw new Error('Conflicting application history binding');
    row.capabilities.push({ id: pin.capabilityId, title: display.capabilityTitle });
  }
  return rows.size ? { applications: appSessionSnapshotsSchema.parse([...rows.values()]) } : {};
}
