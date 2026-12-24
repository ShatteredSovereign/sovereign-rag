import { describe, expect, it } from 'vitest';
import { buildBundle } from '../src/bundle.js';
import { ingestMarkdown, ingestOoxml } from '../src/extractors/index.js';
import { escapeHtml, startViewerServer } from '../src/viewer.js';

const ISSUER = 'acme';
const TENANT = 'tenant-a';
const REVISION = 'rev-1';
const XSS_PAYLOAD = '<img src=x onerror="alert(1)">\'&<b>x</b>';
const NON_LOOPBACK_HOSTS: readonly string[] = ['0.0.0.0', '::', '192.168.1.5'];
const READ_ROUTES: readonly string[] = [
  '/api/summary',
  '/api/nodes',
  '/api/unresolved',
  '/api/review',
  '/api/lookup?key=doc:a',
  '/api/search?q=alpha',
];
const WRITE_ROUTES: readonly (readonly [string, string])[] = [
  ['POST', '/'],
  ['PUT', '/api/nodes'],
  ['DELETE', '/api/summary'],
];

type Bundle = ReturnType<typeof buildBundle>;

function makeBundle(): Bundle {
  const markdown = ingestMarkdown({
    docKey: 'doc:a',
    issuer: ISSUER,
    tenant: TENANT,
    title: 'Alpha',
    content: '# Alpha\n\nalpha beta gamma\n',
  });
  const ooxml = ingestOoxml({
    docKey: 'doc:b',
    issuer: ISSUER,
    tenant: TENANT,
    title: 'Beta',
    extraction: {
      text: 'beta delta epsilon',
      review: {
        tier: 'flagged',
        flags: [{ code: 'E-401', severity: 'high', message: XSS_PAYLOAD }],
      },
    },
  });
  return buildBundle([markdown, ooxml], { issuer: ISSUER, tenant: TENANT, revision: REVISION });
}

async function startLoopbackViewer(): Promise<{ baseUrl: string; close: () => Promise<void> }> {
  const server = await startViewerServer(makeBundle(), { host: '127.0.0.1', port: 0 });
  return {
    baseUrl: server.url.replace(/\/+$/, ''),
    close: async (): Promise<void> => {
      await server.close();
    },
  };
}

async function rejectsBind(host: string): Promise<boolean> {
  try {
    await startViewerServer(makeBundle(), { host, port: 0 });
    return false;
  } catch {
    return true;
  }
}

describe('viewer security', () => {
  it('escapeHtml escapes <, >, &, " and \'', () => {
    const escaped = escapeHtml('<img src="x">&\'');
    expect(escaped).toContain('&lt;');
    expect(escaped).toContain('&gt;');
    expect(escaped).toContain('&amp;');
    expect(escaped).toContain('&quot;');
    expect(escaped).toMatch(/&#(?:0*39|[xX]27);/);
    expect(escaped).not.toContain('<');
    expect(escaped).not.toContain('>');
    expect(escaped).not.toContain('"');
    expect(escaped).not.toContain("'");
    expect(escaped).not.toMatch(/&(?!#?\w{1,8};)/);
  });

  it('refuses to bind non-loopback hosts', async () => {
    for (const host of NON_LOOPBACK_HOSTS) {
      expect(await rejectsBind(host)).toBe(true);
    }
  });

  it('serves hardened, escaped HTML on loopback', async () => {
    const viewer = await startLoopbackViewer();
    try {
      const res = await fetch(`${viewer.baseUrl}/`);
      expect(res.status).toBe(200);
      expect(res.headers.get('content-type') ?? '').toContain('text/html');
      expect(res.headers.get('content-security-policy') ?? '').not.toBe('');
      expect(res.headers.get('x-content-type-options')).toBe('nosniff');
      expect(res.headers.get('x-frame-options')).toBe('DENY');
      expect(res.headers.get('referrer-policy')).toBe('no-referrer');
      const body = await res.text();
      expect(body.toLowerCase()).toContain('<!doctype html');
      expect(body).not.toMatch(/(?:src|href)\s*=\s*["']?(?:https?:)?\/\//i);
      expect(body).not.toContain('<img src=x');
      expect(body).not.toContain('onerror="alert(1)"');
      expect(body).toContain('&lt;img');
      expect(body).toContain('&amp;');
    } finally {
      await viewer.close();
    }
  });

  it('is read-only: 405 on writes, 200 JSON on reads, 400/404 on bad routes', async () => {
    const viewer = await startLoopbackViewer();
    try {
      for (const [method, path] of WRITE_ROUTES) {
        const res = await fetch(`${viewer.baseUrl}${path}`, { method });
        expect(res.status).toBe(405);
      }
      for (const path of READ_ROUTES) {
        const res = await fetch(`${viewer.baseUrl}${path}`);
        expect(res.status).toBe(200);
        expect(res.headers.get('content-type') ?? '').toContain('application/json');
        const payload: unknown = await res.json();
        expect(payload).not.toBeUndefined();
      }
      const badKey = await fetch(`${viewer.baseUrl}/api/lookup?key=not-a-doc`);
      expect(badKey.status).toBe(400);
      const unknown = await fetch(`${viewer.baseUrl}/api/definitely-not-a-route`);
      expect(unknown.status).toBe(404);
    } finally {
      await viewer.close();
    }
  });
});
