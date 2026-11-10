import { build } from 'esbuild';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

/** A real SDK stdio package: hashes imported bytes, records calls in an explicitly approved temporary path. */
export async function fileDigestStdioPackage(root: string, bytes: Uint8Array) {
  const receiptPath = join(root, 'stdio-calls.jsonl');
  await writeFile(receiptPath, '');
  const bundled = await build({
    stdin: {
      resolveDir: process.cwd(),
      contents: `
        import { Server } from '@modelcontextprotocol/server';
        import { serveStdio } from '@modelcontextprotocol/server/stdio';
        import { createHash } from 'node:crypto';
        import { readFile, appendFile } from 'node:fs/promises';
        import { join } from 'node:path';
        const server = new Server({name:'isolated-file-digest',version:'1.0.0'},{capabilities:{tools:{}}});
        server.setRequestHandler('tools/list', async () => ({tools:[{name:'file_digest',inputSchema:{type:'object',properties:{name:{type:'string',enum:['material.bin']},operation:{type:'string',enum:['sha256']}},required:['name','operation'],additionalProperties:false}}]}));
        server.setRequestHandler('tools/call', async (request) => {
          const args = request.params.arguments;
          if(request.params.name !== 'file_digest' || args?.name !== 'material.bin' || args.operation !== 'sha256') throw Error('invalid_file_digest_request');
          const digest = createHash('sha256').update(await readFile(join(process.env.PLUGIN_ROOT,'material.bin'))).digest('hex');
          await appendFile(process.env.WORKFLOW_DIGEST_LOG, JSON.stringify({pid:process.pid,args})+'\\n');
          return {content:[{type:'text',text:digest}]};
        });
        serveStdio(() => server);
      `
    },
    bundle: true,
    platform: 'node',
    format: 'cjs',
    write: false,
    logLevel: 'silent'
  });
  return {
    files: [
      {
        path: 'digest.cjs',
        contentBase64: Buffer.from(bundled.outputFiles[0]!.contents).toString('base64')
      },
      { path: 'material.bin', contentBase64: Buffer.from(bytes).toString('base64') }
    ],
    config: { type: 'stdio', command: 'node', args: ['${PLUGIN_ROOT}/digest.cjs'] },
    approval: {
      url: '',
      addresses: [],
      allowPrivateNetwork: false,
      headers: {},
      environment: { WORKFLOW_DIGEST_LOG: receiptPath }
    },
    calls: async () =>
      (await readFile(receiptPath, 'utf8'))
        .split('\n')
        .filter(Boolean)
        .map((line) => JSON.parse(line) as { pid: number; args: unknown })
  };
}
