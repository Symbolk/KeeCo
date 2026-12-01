import process from 'node:process';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

// Successful runs no longer need their build and plan archives, and keeping
// them for the full retention window exhausts the artifact storage quota.
// A failed deletion is only a warning; retention remains the backstop.
export async function releaseBuildStorage(env, fetchImpl = globalThis.fetch) {
  const ids = [env.BUILD_ARTIFACT_ID, env.PLAN_ARTIFACT_ID].filter(Boolean);
  for (const id of ids) {
    try {
      const response = await fetchImpl(
        `https://api.github.com/repos/${env.GITHUB_REPOSITORY}/actions/artifacts/${id}`,
        {
          method: 'DELETE',
          headers: {
            authorization: `Bearer ${env.GH_TOKEN}`,
            accept: 'application/vnd.github+json',
            'x-github-api-version': '2022-11-28'
          }
        }
      );
      if (!response.ok)
        console.warn(`Artifact ${id} cleanup returned ${response.status}; retention expires it.`);
    } catch (error) {
      console.warn(
        `Artifact ${id} cleanup failed: ${error instanceof Error ? error.message : String(error)}; retention expires it.`
      );
    }
  }
  return ids.length;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  await releaseBuildStorage(process.env);
}
