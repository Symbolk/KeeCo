import { createServer } from 'node:https';
import { expect, it } from 'vitest';
import { newEntityId } from '@keeco/ids';
import { generatePeerCertificate, peerTlsRequest } from '@keeco/connections';

it('reports an unknown result after the peer accepted the body then lost the receipt', async () => {
  const a = await generatePeerCertificate(newEntityId()),
    b = await generatePeerCertificate(newEntityId());
  let accepted = 0;
  const server = createServer(
    {
      key: b.privateKey,
      cert: b.certificate,
      minVersion: 'TLSv1.3',
      requestCert: true,
      rejectUnauthorized: false
    },
    async (req) => {
      for await (const _chunk of req) {
        /* real encrypted request */
      }
      accepted++;
      req.socket.destroy();
    }
  );
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    await expect(
      peerTlsRequest({
        endpoint: `https://127.0.0.1:${(server.address() as { port: number }).port}`,
        certificate: a.certificate,
        privateKey: a.privateKey,
        peerCertificate: b.certificate,
        path: '/v1/pair/request',
        body: { version: 1 }
      })
    ).rejects.toThrow('peer_result_unknown');
    expect(accepted).toBe(1);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
