import { readFile, realpath } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { join, resolve } from 'node:path';
const root = fileURLToPath(new URL('../', import.meta.url));
const sha256 = async (path) =>
  createHash('sha256')
    .update(await readFile(path))
    .digest('hex');
/** Generate operator config only. This neither changes installation state nor grants permissions. */
export async function knowledgeRegistration({
  python,
  crawlerRoot,
  sourcesPath,
  networkHosts,
  defaultSources,
  video
}) {
  const entry = join(root, 'engine/host-adapter.mjs');
  return {
    id: 'knowledge-subscription',
    entry: process.execPath,
    args: [join(root, 'engine/server.mjs')],
    hostAdapter: {
      entry,
      sha256: await sha256(entry),
      resources: 'host',
      timeoutMs: video ? 600000 : 300000,
      capabilities: [
        'model.chat',
        'network.request',
        'artifacts.write',
        'progress.report',
        'artifacts.deliver',
        ...(video
          ? ['artifacts.context', 'artifacts.read', 'speech.synthesize', 'ids.allocate']
          : [])
      ],
      networkHosts,
      configuration: {
        python: resolve(python),
        modelTimeoutMs: video ? '120000' : '60000',
        crawlerRoot: await realpath(crawlerRoot),
        workerSha256: await sha256(join(root, 'python/knowledge_subscription/worker.py')),
        adapterSha256: await sha256(join(root, 'python/knowledge_subscription/adapter.py')),
        ...(video
          ? {
              videoRoot: await realpath(video.root),
              videoCommit: JSON.parse(await readFile(join(root, 'upstream.lock.json'), 'utf8'))
                .video.commit,
              videoAdapterSha256: await sha256(join(root, 'engine/video.mjs')),
              videoWorkerSha256: await sha256(
                join(root, 'python/knowledge_subscription/video_worker.py')
              ),
              videoPatchSha256: await sha256(join(root, 'patches/video-host-media.patch')),
              speechProvider: 'macos-speech',
              speechVoice: video.voice ?? 'Tingting',
              ffmpeg: await realpath(video.ffmpeg),
              ffprobe: await realpath(video.ffprobe)
            }
          : {}),
        ...(defaultSources ? { defaultSources: JSON.stringify(defaultSources) } : {}),
        ...(sourcesPath
          ? { sourcesPath: await realpath(sourcesPath), sourcesSha256: await sha256(sourcesPath) }
          : {})
      }
    }
  };
}
