import { createHash } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';
import type {
  OwnedAttachmentPort,
  AuthorityRefusal,
  AuthoritySource,
  AuthoritySnapshot
} from '@keeco/interaction-runtime';

/**
 * WP05 browser fixtures — a fully local synthetic site (127.0.0.1, like the
 * WP01 spike) plus the in-memory ports provider-level tests need. Nothing
 * here touches the shared development database, the user's profile dirs or
 * any external network: the egress policy admits the site only through an
 * explicit dev-service mapping, which is exactly the rule under test.
 */

export const WP05_DOWNLOAD_BODY = 'KeeCo WP05 download staging verification\n'.repeat(96);
export const WP05_DOWNLOAD_SHA256 = createHash('sha256').update(WP05_DOWNLOAD_BODY).digest('hex');

const MAIN_HTML = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<title>KeeCo WP05 site</title></head><body>
<h1>WP05 synthetic site</h1>
<form id="form">
  <label for="name">姓名</label><input id="name" name="name" type="text">
  <label for="color">颜色</label>
  <select id="color"><option value="red">红</option><option value="blue">蓝</option></select>
  <button type="button" id="submit" onclick="document.getElementById('status').textContent='submitted'">提交</button>
</form>
<div id="status">idle</div>
<a id="download-link" href="/download">download report</a>
<iframe id="inner-iframe" src="/inner" title="inner"></iframe>
</body></html>`;
const INNER_HTML = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"></head><body>
<input id="frame-note" type="text" aria-label="inner note">
</body></html>`;
const UPLOAD_HTML = `<!doctype html><html><head><meta charset="utf-8"></head><body>
<input type="file" aria-label="other upload">
<input type="text" aria-label="not an upload">
<input type="file" id="file-input" aria-label="upload target"
  onchange="document.getElementById('chosen').textContent = document.getElementById('file-input').files[0] ? document.getElementById('file-input').files[0].name : 'none'">
<span id="chosen">none</span>
</body></html>`;

export interface SyntheticSite {
  readonly baseUrl: string;
  close(): Promise<void>;
}

/** Start the synthetic site on an ephemeral loopback port. */
export function startSite(): Promise<SyntheticSite> {
  const server = createServer((req, res) => {
    const url = req.url ?? '/';
    if (url === '/' || url.startsWith('/?')) {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(MAIN_HTML);
    } else if (url === '/windows' || url === '/detail') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(
        url === '/windows'
          ? `<title>Parent</title><h1>Parent</h1><a href="/detail" target="_blank" rel="opener">Open details</a>`
          : `<title>Details</title><h1>Details</h1><label>Query<input id="value"></label>
        <button onclick="document.querySelector('output').textContent=prompt('Display name','initial') ?? 'cancelled'">Edit</button>
        <button onclick="document.querySelector('output').textContent=confirm('Continue?') ? 'yes':'no'">Confirm</button>
        <button onclick="alert('Saved')">Alert</button><output></output><a href="/download">Download</a>`
      );
    } else if (url === '/native-dialog') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(`<div id="headlessui-dialog-panel-:r11:"><input placeholder="Title" value="keep"></div>
        <div id="headlessui-dialog-panel-:r12:"><input placeholder="Title"></div>`);
    } else if (url === '/inner') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(INNER_HTML);
    } else if (url === '/upload') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(UPLOAD_HTML);
    } else if (url === '/download') {
      res.writeHead(200, {
        'content-type': 'text/plain; charset=utf-8',
        'content-disposition': 'attachment; filename="keeco-wp05-report.txt"'
      });
      res.end(WP05_DOWNLOAD_BODY);
    } else if (url === '/slow-download') {
      // Headers + a partial body, then the response never finishes — the
      // in-progress download A13 refuses to deliver.
      res.writeHead(200, {
        'content-type': 'application/octet-stream',
        'content-disposition': 'attachment; filename="never-finishes.bin"'
      });
      res.write(Buffer.alloc(64 * 1024, 1));
      // Intentionally no res.end().
    } else {
      res.writeHead(404);
      res.end('not found');
    }
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (address === null || typeof address === 'string') throw new Error('no listen address');
      resolve({
        baseUrl: `http://127.0.0.1:${address.port}`,
        close: () => new Promise((done) => server.close(() => done()))
      });
    });
  });
}

/** Fresh launch root (per-resource profiles/downloads) under the temp dir. */
export async function mkLaunchRoot(): Promise<string> {
  return mkdtemp(join(tmpdir(), 'keeco-wp05-launch-'));
}

export async function rmLaunchRoot(root: string): Promise<void> {
  await rm(root, { recursive: true, force: true }).catch(() => undefined);
}

/** Dev-service mapping admitting the synthetic site through the egress gate. */
export function siteDevService(
  baseUrl: string,
  label = 'wp05-site'
): { host: string; port: number; label: string } {
  const url = new URL(baseUrl);
  return { host: url.hostname, port: Number(url.port), label };
}

/**
 * In-memory OwnedAttachmentPort: owner-scoped open, sha256-carrying write.
 * Mirrors the port contract (not-owner/not-found refusals) without pulling
 * the real attachment store into provider tests.
 */
export class MemoryAttachments implements OwnedAttachmentPort {
  private readonly entries = new Map<
    string,
    { bytes: Uint8Array; mimeType: string; digest: string; ownerSubjectId: string }
  >();

  async write(input: {
    ownerSubjectId: string;
    runId: string;
    mimeType: string;
    byteSize: number;
    digest: string;
    bytes: Uint8Array;
  }): Promise<{ attachmentId: string }> {
    const attachmentId = `0192f6a1-2b3c-7d4e-9a1b-${input.byteSize.toString().padStart(12, '0')}`;
    this.entries.set(attachmentId, {
      bytes: input.bytes,
      mimeType: input.mimeType,
      digest: input.digest,
      ownerSubjectId: input.ownerSubjectId
    });
    return { attachmentId };
  }

  async open(input: {
    attachmentId: string;
    asSubjectId: string;
  }): Promise<
    { bytes: Uint8Array; mimeType: string; digest: string } | { refused: 'not-found' | 'not-owner' }
  > {
    const entry = this.entries.get(input.attachmentId);
    if (!entry) return { refused: 'not-found' };
    if (entry.ownerSubjectId !== input.asSubjectId) return { refused: 'not-owner' };
    return { bytes: entry.bytes, mimeType: entry.mimeType, digest: entry.digest };
  }
}

/**
 * The account every FakeAuthoritySource snapshot dispatches as — hence the
 * owner resources opened through it get. Client-port tests binding a human
 * controller must bind THIS id: in production the port account IS the user
 * the run acts for (A11 owner scoping).
 */
export const FAKE_AUTHORITY_ACCOUNT = '0192f6a1-2b3c-7d4e-9a1b-3c4d5e6f7a81';

/** Ledger-backed authority source with deterministic epoch/revocation hooks. */
export class FakeAuthoritySource implements AuthoritySource {
  epoch = 'epoch-1';
  revoked = false;
  resolveCount = 0;
  /** Called on every resolve — the test's only injection point. */
  onResolve: (() => void) | null = null;

  async resolve(input: {
    runId: string;
  }): Promise<AuthoritySnapshot | { refused: AuthorityRefusal }> {
    this.resolveCount += 1;
    this.onResolve?.();
    if (this.revoked) {
      return {
        refused: {
          kind: 'revoked',
          error: {
            code: 'authorization_revoked',
            message: 'session revoked',
            recovery: 'stop',
            retryable: false
          }
        }
      };
    }
    return {
      facts: {
        subjectId: FAKE_AUTHORITY_ACCOUNT,
        policyRevision: 'policy-wp05',
        grantRef: `grant:${input.runId}`,
        selection: {}
      },
      epoch: this.epoch
    };
  }

  async currentEpoch(_runId: string): Promise<string> {
    // Ledger discipline: a revocation always moves the epoch — the cache is
    // only valid while the epoch stands (§13.1).
    return this.revoked ? `${this.epoch}:revoked` : this.epoch;
  }
}
