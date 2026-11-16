import type {
  StandardActor,
  StandardPackageSupply,
  StandardPluginService
} from '@keeco/plugin-platform';
import type { PluginBrowserHost } from './plugin-browser-host.js';

export async function installGeneratedBundle(
  service: StandardPluginService,
  browser: PluginBrowserHost,
  input: {
    actor: StandardActor;
    supply: StandardPackageSupply;
    origin: string | null;
    producer: 'klein' | 'appweave';
    receipt: string;
    assertCurrent(): Promise<void>;
  }
) {
  const { actor, supply } = input;
  await input.assertCurrent();
  const revisions = (await service.listRevisions(actor)).filter(
    (rev) => rev.packageKey === supply.packageKey
  );
  if (
    input.producer === 'klein' &&
    revisions.some(
      ({ originalManifest: { keeco } }) =>
        !keeco ||
        typeof keeco !== 'object' ||
        !('generatedBy' in keeco) ||
        keeco.generatedBy !== 'Klein'
    )
  )
    throw Error('Generated plugin name is already in use; choose another packageKey');
  const revision =
    revisions.find((row) => row.digest === supply.digest) ??
    (await service.importPackage(
      actor,
      supply,
      input.producer + '-import.' + input.receipt,
      revisions[0]?.digest ?? null
    ));
  await input.assertCurrent();
  const existing = (await service.listInstallations(actor)).find(
    ({ installation, revision: rev }) =>
      rev.packageKey === supply.packageKey &&
      installation.scopeKind === 'user' &&
      installation.scopeId === actor.subjectId &&
      installation.observedState !== 'tombstoned'
  );
  // Upgrades preserve the installation ID. A receipt for an older revision cannot roll it back.
  if (existing && existing.revision.sequence > revision.sequence)
    throw Error('plugin_revision_superseded');
  let installation =
    existing?.installation ??
    (await service.install(actor, {
      packageId: revision.packageId,
      scopeKind: 'user',
      scopeId: actor.subjectId,
      idempotencyKey: input.producer + '-install.' + input.receipt
    }));
  if (installation.observedState === 'tombstoned') throw Error('plugin_installation_revoked');
  if (input.origin) await browser.bindOrigin(actor, installation.id, revision.digest, input.origin);
  let activate =
    installation.controlVersion === 1 && installation.observedState === 'installed_disabled';
  if (installation.packageId !== revision.packageId) {
    await input.assertCurrent();
    installation = await service.upgrade(
      actor,
      installation.id,
      installation.controlVersion,
      revision.packageId
    );
    activate = existing?.installation.desiredState === 'enabled';
  }
  if (activate) {
    await input.assertCurrent();
    installation = await service.enable(
      actor,
      installation.id,
      installation.controlVersion,
      revision.digest
    );
  }
  await input.assertCurrent();
  return {
    packageId: revision.packageId,
    packageKey: revision.packageKey,
    installationId: installation.id,
    artifactDigest: revision.digest,
    state: installation.observedState
  };
}
