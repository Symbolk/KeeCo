import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const edge = join(process.cwd(), 'deploy/edge');
const retiredLinKeeDeck = [
  'tongminglaic',
  'tongmin',
  'linkeedeck',
  '28080',
  '5173',
  'artifacttrace',
  'sophclaw',
  'docs-site',
  'gateway:8081',
  'frontend:80',
  'api:8080',
  'upgrade-insecure-requests',
  'strict-transport-security'
];

function read(name: string): string {
  return readFileSync(join(edge, name), 'utf8').toLowerCase();
}

describe('KeeCo edge proxy', () => {
  it('keeps 8080 on the Node gateway and drops retired LinKeeDeck hops', () => {
    const files = [
      'nginx.conf',
      'nginx.local-dev.conf',
      'Caddyfile',
      'nginx-security-headers.conf'
    ];
    for (const name of files) {
      const body = read(name);
      for (const token of retiredLinKeeDeck) {
        expect(body, `${name} still mentions ${token}`).not.toContain(token);
      }
    }
    expect(read('nginx.conf')).toContain('api:4310');
    expect(read('nginx.local-dev.conf')).toContain('127.0.0.1:4310');
    expect(read('Caddyfile')).toContain('api:4310');
  });

  it('keeps 8081 as the local community entry and 8080 as KeeCo-only', () => {
    const local = read('nginx.local-dev.conf');
    expect(local).toContain('community.conf');
    expect(local).toMatch(/8081.*community|community.*8081/);
    expect(local).not.toContain('community_api');
    expect(local).not.toContain('community_frontend');
    expect(read('nginx.conf')).not.toContain('community.conf');
    expect(read('Caddyfile')).not.toContain('community.conf');
  });

  it('keeps the local template renderable without leftover placeholders in comments only', () => {
    const template = readFileSync(join(edge, 'nginx.local-dev.conf'), 'utf8');
    expect(template).toContain('__OPTIONAL_LAN_LISTENERS__');
    expect(template).toContain('__OPTIONAL_SSL_CERTS__');
    expect(template).toContain('proxy_pass http://keeco');
    const upstreams = [...template.matchAll(/proxy_pass (https?:\/\/[^;]+);/g)].map(
      (match) => match[1]
    );
    // The unified desktop app serves /ux/ from the SAME gateway (the prototype
    // review server on 5188 retired with the prototype phase) — every proxy
    // hop is the keeco upstream, and a stale review-server hop fails loudly.
    expect(upstreams.every((url) => url === 'http://keeco')).toBe(true);
    expect(template).not.toContain('5188');
    expect(template).toMatch(/location \^~ \/ux\/ \{\s*proxy_pass http:\/\/keeco;/);
  });

  it('renders an optional LAN listener without restoring retired upstreams', () => {
    const template = readFileSync(join(edge, 'nginx.local-dev.conf'), 'utf8');
    const rendered = template
      .replaceAll('__OPTIONAL_LAN_LISTENERS__', 'listen 10.0.0.8:8080;')
      .replaceAll('__OPTIONAL_SSL_CERTS__', '');
    expect(rendered).toContain('listen 10.0.0.8:8080;');
    expect(rendered).toContain('include /opt/homebrew/etc/nginx/community.conf');
    expect(rendered).not.toContain('__OPTIONAL_');
    expect(rendered).not.toMatch(/28080|5173|tongminglaic|linkeedeck/i);
    expect(rendered).toContain('server 127.0.0.1:4310;');
  });
});
