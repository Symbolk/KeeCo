import fs from 'node:fs/promises';
import crypto from 'node:crypto';
const root = new URL('./', import.meta.url);
const repos = [
  'langchain-ai/langgraph',
  'langchain-ai/deepagents',
  'microsoft/agent-framework',
  'microsoft/autogen',
  'microsoft/semantic-kernel',
  'openai/openai-agents-python',
  'google/adk-python',
  'strands-agents/sdk-python',
  'pydantic/pydantic-ai',
  'crewAIInc/crewAI',
  'agno-agi/agno',
  'letta-ai/letta',
  'agentscope-ai/agentscope',
  'run-llama/llama_index',
  'deepset-ai/haystack',
  'mastra-ai/mastra',
  'voltagent/voltagent',
  'langgenius/dify',
  'langflow-ai/langflow',
  'FlowiseAI/Flowise',
  'bytedance/deer-flow',
  'OpenHands/OpenHands',
  'openai/codex',
  'anomalyco/opencode',
  'openclaw/openclaw',
  'NousResearch/hermes-agent',
  'deepseek-ai/deepseek-harness',
  'zai-org/ZCode',
  'camel-ai/camel',
  'FoundationAgents/MetaGPT',
  'huggingface/smolagents',
  'stanfordnlp/dspy',
  'mem0ai/mem0',
  'getzep/graphiti',
  'langfuse/langfuse',
  'modelcontextprotocol/modelcontextprotocol',
  'a2aproject/A2A',
  'agentclientprotocol/agent-client-protocol',
  'ag-ui-protocol/ag-ui',
  'google/A2UI',
  'e2b-dev/E2B',
  'daytonaio/daytona',
  'temporalio/sdk-typescript',
  'n8n-io/n8n'
];
await fs.mkdir(new URL('sources/', root), { recursive: true });
const results = [];
async function collect(repo) {
  const id = repo.replace('/', '--');
  for (const path of ['README.md', 'readme.md']) {
    const url = `https://raw.githubusercontent.com/${repo}/HEAD/${path}`;
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(25000) });
      if (!response.ok) continue;
      const body = await response.text();
      await fs.writeFile(new URL(`sources/${id}.md`, root), body);
      const item = {
        repo,
        url,
        responseUrl: response.url,
        retrievedAt: new Date().toISOString(),
        bytes: Buffer.byteLength(body),
        sha256: crypto.createHash('sha256').update(body).digest('hex'),
        file: `sources/${id}.md`,
        scope: 'README snapshot; HEAD is not a stable release'
      };
      results.push(item);
      console.log(`${repo}: ${body.length} chars`);
      return;
    } catch (error) {
      console.log(`${repo}: ${error.message}`);
    }
  }
  results.push({ repo, error: 'README unavailable', retrievedAt: new Date().toISOString() });
}
for (let i = 0; i < repos.length; i += 6) await Promise.all(repos.slice(i, i + 6).map(collect));
results.sort((a, b) => repos.indexOf(a.repo) - repos.indexOf(b.repo));
await fs.writeFile(
  new URL('sources-lock.json', root),
  JSON.stringify(
    {
      researchDate: '2026-09-30',
      method:
        'Official repository README snapshots, supplemented by official documentation. No upstream program executed; no comparative benchmark. SHA256 identifies retrieved content, not a release pin.',
      sources: results
    },
    null,
    2
  ) + '\n'
);
