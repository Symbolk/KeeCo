import fs from 'node:fs/promises';
import crypto from 'node:crypto';
const root = new URL('./', import.meta.url);
const requests = [
  ['letta-ai/letta-code', 'HEAD', 'README.md'],
  ['OpenHands/software-agent-sdk', 'HEAD', 'README.md'],
  ['browser-use/browser-use', 'HEAD', 'README.md'],
  ['alibaba/OpenSandbox', 'HEAD', 'README.md'],
  ['QwenLM/Qwen-Agent', 'HEAD', 'README.md'],
  ['ag2ai/ag2', 'HEAD', 'README.md'],
  [
    'deepseek-ai/deepseek-harness',
    '4878cdabd87d4041bdaff61d04c966883b9fd07a',
    'packages/core/session/README.md'
  ],
  [
    'deepseek-ai/deepseek-harness',
    '4878cdabd87d4041bdaff61d04c966883b9fd07a',
    'packages/core/agent/README.md'
  ],
  [
    'deepseek-ai/deepseek-harness',
    '4878cdabd87d4041bdaff61d04c966883b9fd07a',
    'packages/goal/goal-round-driver/README.md'
  ],
  ['openai/codex', 'c248f6d48b97eb4a2aa56147a0b11b7d763278b9', 'codex-rs/app-server/README.md'],
  ['openclaw/openclaw', 'f2715ed30db3396b5f3814c1d325467ad5e72664', 'docs/concepts/queue.md'],
  [
    'zai-org/ZCode',
    '29628c9acdb81b703bbd4080c207a0e7ce5e276e',
    'apps/zcode-cli/packages/dynamic-workflow/README.md'
  ]
];
const results = [];
for (let i = 0; i < requests.length; i += 4)
  await Promise.all(
    requests.slice(i, i + 4).map(async ([repo, commit, path]) => {
      const url = `https://raw.githubusercontent.com/${repo}/${commit}/${path}`;
      try {
        const res = await fetch(url, { signal: AbortSignal.timeout(30000) });
        if (!res.ok) throw new Error(String(res.status));
        const body = await res.text();
        const file = `sources/${repo.replace('/', '--')}--${path.replaceAll('/', '_')}`;
        await fs.writeFile(new URL(file, root), body);
        results.push({
          repo,
          commit,
          path,
          url,
          file,
          sha256: crypto.createHash('sha256').update(body).digest('hex'),
          retrievedAt: new Date().toISOString()
        });
        console.log(repo + ' ' + path + ' ' + body.length);
      } catch (error) {
        results.push({ repo, commit, path, url, error: error.message });
        console.log(repo + ' ERROR ' + error.message);
      }
    })
  );
await fs.writeFile(
  new URL('details-lock.json', root),
  JSON.stringify({ sources: results }, null, 2) + '\n'
);
