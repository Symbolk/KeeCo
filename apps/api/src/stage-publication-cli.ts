import {
  ArtifactService,
  FsBlobStore,
  PgArtifactMetaStore,
  S3ArtifactBlobStore
} from '@keeco/artifacts';
import { configPath, loadConfig } from '@keeco/config';
import { PgCompositionPublicationStore } from '@keeco/plugins';
import { createPool } from '@keeco/storage';
import { stageFirstPartyApiPublication } from './stage-publication.js';

async function main(): Promise<void> {
  const config = await loadConfig(configPath(process.argv.slice(2)));
  if (!config.database || !config.artifacts)
    throw new Error('Publication staging requires database and artifact storage in YAML');
  const pool = createPool(config.database, () => undefined);
  try {
    const blobStore = config.artifacts.s3
      ? new S3ArtifactBlobStore(config.artifacts.s3)
      : new FsBlobStore(config.artifacts.directory!);
    const release = await stageFirstPartyApiPublication({
      config,
      artifacts: new ArtifactService(new PgArtifactMetaStore(pool), blobStore),
      publications: new PgCompositionPublicationStore(pool),
      createdBy: 'local-deployment'
    });
    process.stdout.write(
      `${JSON.stringify({
        publicationId: release.publicationId,
        profileId: release.id,
        tenantId: config.runtime.tenantId,
        workspaceId: config.runtime.workspaceId
      })}\n`
    );
  } finally {
    await pool.end();
  }
}

main().catch(() => {
  console.error('KeeCo could not stage the API publication; check config and artifact storage.');
  process.exitCode = 1;
});
