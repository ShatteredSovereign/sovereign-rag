import { describe, expect, it } from 'vitest';
import { buildBundle } from '../src/bundle.js';
import { ingestMarkdown, ingestOoxml } from '../src/extractors/index.js';
import { startViewerServer } from '../src/viewer.js';
import { SOVEREIGN_CROWN_SVG, SOVEREIGN_VIEWER_CSS } from '../src/viewerBrand.js';

const HOSTILE = '<script>alert(1)</script>"><svg onload=alert(2)>';

/** Exact Crown geometry from sovereign-accounting src/ui/design-system/brand.ts (PR #31). */
const CANONICAL_CROWN_PARTS: readonly string[] = [
  'viewBox="0 0 32 32"',
  '<rect x="2" y="2" width="28" height="28" rx="6" fill="#13131A" stroke="#3B2667" stroke-width="1.5"/>',
  '<path d="M7.5 21.5L9.5 11.5L13.5 15.5L16 9.5L18.5 15.5L22.5 11.5L24.5 21.5H7.5Z" fill="#C9A24B"/>',
  '<rect x="7.5" y="22.8" width="17" height="1.8" rx="0.9" fill="#D4AF37"/>',
];

const LIGHT_TOKENS: readonly string[] = [
  '--sov-bg-canvas: #FAF9F7', '--sov-bg-surface: #FFFFFF', '--sov-accent: #342056', '--sov-gold: #A67C1E', '--sov-ok: #1F7A52',
];
const DARK_TOKENS: readonly string[] = [
  '--sov-bg-canvas: #0C0C10', '--sov-bg-surface: #13131A', '--sov-border: #241B35', '--sov-border-strong: #3B2667',
  '--sov-accent: #C9A24B', '--sov-gold: #D4AF37', '--sov-ok: #2E9E6B',
];

function makeBundle(): ReturnType<typeof buildBundle> {
  const a = ingestMarkdown({ docKey: 'doc:a', issuer: 'acme', tenant: 't', title: 'A', content: '# A\n\nalpha' });
  const b = ingestOoxml({
    docKey: 'doc:b',
    issuer: 'acme',
    tenant: 't',
    title: 'B',
    extraction: { text: 'beta', review: { tier: 'flagged', flags: [{ code: 'E-1', severity: 'high', message: HOSTILE }] } },
  });
  return buildBundle([a, b], { issuer: 'acme', tenant: 't', revision: 'r1' });
}

async function fetchViewer(): Promise<{ html: string; js: string; csp: string; close: () => Promise<void> }> {
  const server = await startViewerServer(makeBundle(), { host: '127.0.0.1', port: 0 });
  const root = await fetch(`${server.url}/`);
  const html = await root.text();
  const js = await (await fetch(`${server.url}/app.js`)).text();
  return {
    html,
    js,
    csp: root.headers.get('content-security-policy') ?? '',
    close: async (): Promise<void> => {
      await server.close();
    },
  };
}

describe('viewer Sovereign brand alignment', () => {
  it('renders the exact canonical Sovereign Crown emblem inline', async () => {
    const v = await fetchViewer();
    try {
      for (const part of CANONICAL_CROWN_PARTS) {
        expect(SOVEREIGN_CROWN_SVG).toContain(part);
        expect(v.html).toContain(part);
      }
      expect(v.html).toContain('Sovereign Documents');
    } finally {
      await v.close();
    }
  });

  it('ships the canonical light and dark Sovereign tokens, system fonts and tabular numerals', () => {
    for (const token of [...LIGHT_TOKENS, ...DARK_TOKENS]) expect(SOVEREIGN_VIEWER_CSS).toContain(token);
    expect(SOVEREIGN_VIEWER_CSS).toContain(':root[data-theme="dark"]');
    expect(SOVEREIGN_VIEWER_CSS).toContain('@media (prefers-color-scheme: dark)');
    expect(SOVEREIGN_VIEWER_CSS).toContain(':root:not([data-theme="light"])');
    expect(SOVEREIGN_VIEWER_CSS).toContain('font-variant-numeric: tabular-nums');
    expect(SOVEREIGN_VIEWER_CSS).toContain('--sov-font-sans: system-ui');
    expect(SOVEREIGN_VIEWER_CSS).not.toMatch(/@import|url\(/i);
    expect(SOVEREIGN_VIEWER_CSS).not.toMatch(/gradient|glow/i);
  });

  it('offers a light/dark toggle driven only by the same-origin /app.js script', async () => {
    const v = await fetchViewer();
    try {
      expect(v.html).toContain('id="theme-toggle"');
      expect(v.html).toContain('<script src="/app.js" defer></script>');
      expect(v.html.match(/<script\b/gi)).toHaveLength(1);
      expect(v.html.replace(/<style>[\s\S]*?<\/style>/, '')).not.toMatch(/<[a-z][^>]*\son[a-z]+\s*=/i);
      expect(v.js).toContain('theme-toggle');
      expect(v.js).toContain('setAttribute("data-theme"');
      expect(v.csp).toContain("script-src 'self'");
      expect(v.csp).not.toContain("script-src 'unsafe-inline'");
      expect(v.csp).toContain("default-src 'none'");
    } finally {
      await v.close();
    }
  });

  it('keeps hostile document keys and review flags escaped in the branded markup', async () => {
    const v = await fetchViewer();
    try {
      expect(v.html).not.toContain('<script>alert(1)</script>');
      expect(v.html).not.toContain('<svg onload=alert(2)>');
      expect(v.html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    } finally {
      await v.close();
    }
  });

  it('loads no external origins', async () => {
    const v = await fetchViewer();
    try {
      expect(v.html).not.toMatch(/(?:src|href)\s*=\s*["']?(?:https?:)?\/\//i);
      expect(v.html).not.toMatch(/infinite os/i);
    } finally {
      await v.close();
    }
  });
});
