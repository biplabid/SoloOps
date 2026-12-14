/**
 * SoloOps Tailwind preset.
 *
 * Token NAMES deliberately mirror the Material-3 names emitted by the Stitch
 * MCP export (`surface-container-lowest`, `on-surface-variant`, ...) so that
 * markup pulled from a Stitch screen converts into a React component without
 * a class rename pass. The DESIGN.md status ramp is layered on top as
 * `success|warning|danger|info` because Stitch has no slot for it.
 */
const theme = require('./src/stitch-theme.json');

/** M3 `snake_case` -> Tailwind `kebab-case`. */
const colors = Object.fromEntries(
  Object.entries(theme.namedColors).map(([k, v]) => [k.replace(/_/g, '-'), v]),
);

/** DESIGN.md §2 "Status & Semantic Indicators". */
const status = {
  success: { DEFAULT: '#10b981', fg: '#047857', subtle: '#ecfdf5' },
  warning: { DEFAULT: '#f59e0b', fg: '#b45309', subtle: '#fffbeb' },
  danger: { DEFAULT: '#f43f5e', fg: '#be123c', subtle: '#fff1f2' },
  info: { DEFAULT: '#0284c7', fg: '#0369a1', subtle: '#f0f9ff' },
};

/** Left accent border colour per planner activity category (DESIGN.md §5.4). */
const category = {
  'cat-job-hunt': '#4f46e5',
  'cat-client-delivery': '#10b981',
  'cat-interview-prep': '#f59e0b',
  'cat-admin-tax': '#0284c7',
};

const fontFamily = {};
const fontSize = {};
for (const [name, t] of Object.entries(theme.typography)) {
  fontFamily[name] = [t.fontFamily];
  fontSize[name] = [t.fontSize, { lineHeight: t.lineHeight, fontWeight: t.fontWeight }];
}

module.exports = {
  darkMode: 'class',
  theme: {
    extend: {
      colors: { ...colors, ...status, ...category, 'slate-dark': '#0f172a' },
      spacing: { ...theme.spacing },
      borderRadius: { DEFAULT: '0.125rem', lg: '0.25rem', xl: '0.5rem', full: '0.75rem' },
      fontFamily,
      fontSize,
      boxShadow: {
        sm: '0 1px 4px rgba(0,0,0,0.06)',
        card: '0 1px 8px rgba(0,0,0,0.04)',
        'nav-up': '0 -2px 12px rgba(0,0,0,0.04)',
        primary: '0 1px 4px rgba(79,70,229,0.25)',
      },
      maxWidth: { shell: '1280px', content: '720px' },
    },
  },
  plugins: [
    ({ addUtilities }) => {
      addUtilities({
        '.no-scrollbar': { 'scrollbar-width': 'none', '-ms-overflow-style': 'none' },
        '.no-scrollbar::-webkit-scrollbar': { display: 'none' },
        '.pb-safe': { 'padding-bottom': 'env(safe-area-inset-bottom, 0px)' },
        '.pt-safe': { 'padding-top': 'env(safe-area-inset-top, 0px)' },
        '.tnum': { 'font-variant-numeric': 'tabular-nums' },
      });
    },
  ],
};
