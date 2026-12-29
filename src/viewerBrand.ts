import { CPA_PRESENTATION_CSS } from "./cpa-presentation.js";
/**
 * Public Sovereign brand presentation for the read-only local viewer.
 *
 * Mirrors the canonical Sovereign UI tokens and geometric Crown emblem from
 * `sovereign-accounting` (`src/ui/design-system/`, ADR 0012): restrained
 * obsidian, deep purple, muted gold and emerald, in light and dark themes.
 * Everything is inline and offline: zero external CDNs, fonts, or images.
 *
 * @packageDocumentation
 */

/** Exact geometric Sovereign Crown inline SVG emblem (32x32 viewBox, antique gold on obsidian). */
export const SOVEREIGN_CROWN_SVG = [
  '<svg class="sov-emblem" width="28" height="28" viewBox="0 0 32 32" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">',
  '<rect x="2" y="2" width="28" height="28" rx="6" fill="#13131A" stroke="#3B2667" stroke-width="1.5"/>',
  '<path d="M7.5 21.5L9.5 11.5L13.5 15.5L16 9.5L18.5 15.5L22.5 11.5L24.5 21.5H7.5Z" fill="#C9A24B"/>',
  '<rect x="7.5" y="22.8" width="17" height="1.8" rx="0.9" fill="#D4AF37"/>',
  "</svg>",
].join("");

/** Sovereign light ledger and dark obsidian theme CSS, served inside the page's inline `<style>`. */
export const SOVEREIGN_VIEWER_CSS = "*, *::before, *::after { box-sizing: border-box; }\n:root {\n  --sov-font-sans: system-ui, -apple-system, BlinkMacSystemFont, \"Segoe UI\", Roboto, sans-serif;\n  --sov-font-mono: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;\n  --sov-bg-canvas: #FAF9F7; --sov-bg-surface: #FFFFFF; --sov-bg-subtle: #F3F0F7; --sov-bg-nav: #13131A;\n  --sov-border: #E5E1EC; --sov-border-strong: #CBC3D8;\n  --sov-ink: #121118; --sov-ink-2: #353144; --sov-ink-muted: #655F78;\n  --sov-accent: #342056; --sov-accent-hover: #261642; --sov-accent-soft: #F1ECF9; --sov-gold: #A67C1E;\n  --sov-ok: #1F7A52; --sov-ok-soft: #EAF7F1; --sov-warn: #A67C1E; --sov-warn-soft: #FDF8EB;\n  --sov-danger: #B4232C; --sov-danger-soft: #FDF0F1;\n  --sov-shadow-sm: 0 1px 2px rgba(18, 17, 24, 0.06); --sov-shadow-md: 0 4px 12px rgba(18, 17, 24, 0.09);\n  color-scheme: light;\n}\n@media (prefers-color-scheme: dark) {\n  :root:not([data-theme=\"light\"]) {\n    --sov-bg-canvas: #0C0C10; --sov-bg-surface: #13131A; --sov-bg-subtle: #1B1626; --sov-bg-nav: #09090D;\n    --sov-border: #241B35; --sov-border-strong: #3B2667;\n    --sov-ink: #F3F1F8; --sov-ink-2: #CFC9DC; --sov-ink-muted: #948CA8;\n    --sov-accent: #C9A24B; --sov-accent-hover: #D4AF37; --sov-accent-soft: #241B35; --sov-gold: #D4AF37;\n    --sov-ok: #2E9E6B; --sov-ok-soft: #102B20; --sov-warn: #C9A24B; --sov-warn-soft: #2B2312;\n    --sov-danger: #D64550; --sov-danger-soft: #2F1418;\n    --sov-shadow-sm: 0 1px 2px rgba(0, 0, 0, 0.4); --sov-shadow-md: 0 6px 16px rgba(0, 0, 0, 0.5);\n    color-scheme: dark;\n  }\n}\n:root[data-theme=\"dark\"] {\n  --sov-bg-canvas: #0C0C10; --sov-bg-surface: #13131A; --sov-bg-subtle: #1B1626; --sov-bg-nav: #09090D;\n  --sov-border: #241B35; --sov-border-strong: #3B2667;\n  --sov-ink: #F3F1F8; --sov-ink-2: #CFC9DC; --sov-ink-muted: #948CA8;\n  --sov-accent: #C9A24B; --sov-accent-hover: #D4AF37; --sov-accent-soft: #241B35; --sov-gold: #D4AF37;\n  --sov-ok: #2E9E6B; --sov-ok-soft: #102B20; --sov-warn: #C9A24B; --sov-warn-soft: #2B2312;\n  --sov-danger: #D64550; --sov-danger-soft: #2F1418;\n  --sov-shadow-sm: 0 1px 2px rgba(0, 0, 0, 0.4); --sov-shadow-md: 0 6px 16px rgba(0, 0, 0, 0.5);\n  color-scheme: dark;\n}\nhtml, body { margin: 0; padding: 0; background: var(--sov-bg-canvas); color: var(--sov-ink); font-family: var(--sov-font-sans); font-size: 14px; line-height: 1.5; }\n.sov-topbar { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 10px 24px; background: var(--sov-bg-surface); border-bottom: 1px solid var(--sov-border); border-top: 3px solid var(--sov-gold); position: sticky; top: 0; z-index: 20; }\n.sov-wordmark { display: inline-flex; align-items: center; gap: 10px; font-size: 15px; color: var(--sov-ink); letter-spacing: -0.01em; }\n.sov-wordmark small { display: block; font-size: 12px; font-weight: 400; color: var(--sov-ink-muted); letter-spacing: 0; }\n.sov-main { max-width: 1040px; margin: 0 auto; padding: 20px 24px 40px; display: flex; flex-direction: column; gap: 16px; }\n.sov-card { background: var(--sov-bg-surface); border: 1px solid var(--sov-border); border-radius: 8px; padding: 16px; box-shadow: var(--sov-shadow-sm); }\n.sov-card h2 { margin: 0 0 12px; font-size: 15px; font-weight: 600; color: var(--sov-ink); }\n.sov-meta { display: flex; flex-wrap: wrap; gap: 8px 20px; margin: 0; font-size: 13px; color: var(--sov-ink-2); }\n.sov-meta div { display: flex; gap: 6px; align-items: baseline; min-width: 0; }\n.sov-meta dt { color: var(--sov-ink-muted); }\n.sov-meta dd { margin: 0; }\n.sov-num, .sov-meta dd, code, pre { font-variant-numeric: tabular-nums; }\ncode { font-family: var(--sov-font-mono); font-size: 12.5px; background: var(--sov-bg-subtle); color: var(--sov-ink); padding: 0.1rem 0.35rem; border-radius: 4px; overflow-wrap: anywhere; }\npre { font-family: var(--sov-font-mono); font-size: 12.5px; background: var(--sov-bg-subtle); color: var(--sov-ink); border: 1px solid var(--sov-border); padding: 12px; overflow: auto; border-radius: 6px; margin: 12px 0 0; }\nul { margin: 0; padding-left: 1.2rem; }\nli { padding: 3px 0; }\nli::marker { color: var(--sov-ink-muted); }\n.sov-search { display: flex; gap: 8px; flex-wrap: wrap; }\n.sov-input { flex: 1 1 260px; padding: 7px 10px; border: 1px solid var(--sov-border-strong); border-radius: 6px; background: var(--sov-bg-surface); color: var(--sov-ink); font-size: 13.5px; font-family: inherit; }\n.sov-btn { display: inline-flex; align-items: center; gap: 6px; padding: 6px 12px; border-radius: 6px; border: 1px solid var(--sov-border-strong); background: var(--sov-bg-surface); color: var(--sov-ink); font-size: 13px; font-weight: 500; font-family: inherit; cursor: pointer; }\n.sov-btn:hover { background: var(--sov-accent-soft); }\n.sov-btn:focus-visible, .sov-input:focus-visible { outline: 2px solid var(--sov-gold); outline-offset: 1px; }\n.sov-btn-primary { background: var(--sov-accent); border-color: var(--sov-accent); color: #FFFFFF; }\n.sov-btn-primary:hover { background: var(--sov-accent-hover); }\n:root[data-theme=\"dark\"] .sov-btn-primary { color: #0C0C10; font-weight: 600; }\n@media (prefers-color-scheme: dark) { :root:not([data-theme=\"light\"]) .sov-btn-primary { color: #0C0C10; font-weight: 600; } }\n.lookup-btn { padding: 2px 8px; font-size: 12px; margin-left: 4px; }\n.sov-badge { display: inline-flex; align-items: center; padding: 1px 8px; border-radius: 999px; font-size: 11.5px; font-weight: 600; font-variant-numeric: tabular-nums; background: var(--sov-bg-subtle); color: var(--sov-ink-2); vertical-align: middle; }\n.sov-badge-warn { background: var(--sov-warn-soft); color: var(--sov-warn); }\n.sov-badge-danger { background: var(--sov-danger-soft); color: var(--sov-danger); }\n.sov-empty { margin: 0; color: var(--sov-ink-muted); }\n.sov-footer { text-align: center; font-size: 12px; color: var(--sov-ink-muted); padding: 0 24px 24px; }\n@media (max-width: 640px) { .sov-topbar { padding: 10px 14px; } .sov-main { padding: 14px; } }\n.sov-topbar { position: relative; }\n.sov-results { margin-top: 12px; }\n.sov-results article + article { border-top: 1px solid var(--sov-border); padding-top: 12px; margin-top: 12px; }\n.sov-results h3 { margin: 12px 0 8px; font-size: 14px; }\n.sov-excerpt { white-space: pre-wrap; overflow-wrap: anywhere; }" + "\n" + CPA_PRESENTATION_CSS;

/**
 * Theme toggle appended to `/app.js` (an external same-origin script, so the
 * `script-src 'self'` policy allows it). Sets `data-theme` on `<html>`; with no
 * explicit choice the page follows `prefers-color-scheme`. Nothing is persisted.
 */
export const SOVEREIGN_THEME_TOGGLE_JS = [
  'const themeBtn = document.getElementById("theme-toggle");',
  "const darkQuery = window.matchMedia ? window.matchMedia(\"(prefers-color-scheme: dark)\") : null;",
  "function currentTheme() {",
  '  const explicit = document.documentElement.getAttribute("data-theme");',
  '  if (explicit === "dark" || explicit === "light") return explicit;',
  '  return darkQuery && darkQuery.matches ? "dark" : "light";',
  "}",
  "function syncThemeButton() {",
  '  if (!themeBtn) return;',
  '  const dark = currentTheme() === "dark";',
  '  themeBtn.setAttribute("aria-pressed", dark ? "true" : "false");',
  '  themeBtn.textContent = dark ? "Light theme" : "Dark theme";',
  "}",
  "if (themeBtn) themeBtn.addEventListener(\"click\", () => {",
  '  document.documentElement.setAttribute("data-theme", currentTheme() === "dark" ? "light" : "dark");',
  "  syncThemeButton();",
  "});",
  "syncThemeButton();",
].join("\n");
