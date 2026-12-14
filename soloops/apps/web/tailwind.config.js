/** Tokens from the Stitch DESIGN.md. */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        canvas: '#F8FAFC',
        line: '#E2E8F0',
        rail: { DEFAULT: '#0F172A', 2: '#1E293B' },
        brand: { DEFAULT: '#4F46E5', dark: '#4338CA', deep: '#3525CD', soft: '#EEF2FF' },
        ink: { DEFAULT: '#0F172A', 2: '#475569', 3: '#64748B', 4: '#94A3B8' },
      },
      fontFamily: {
        head: ['"Plus Jakarta Sans"', 'system-ui', 'sans-serif'],
        sans: ['Inter', 'system-ui', 'sans-serif'],
        mono: ['"JetBrains Mono"', 'ui-monospace', 'monospace'],
      },
      boxShadow: {
        card: '0 1px 2px 0 rgba(15,23,42,0.04)',
        lift: '0 4px 12px -2px rgba(15,23,42,0.08)',
        pop: '0 10px 25px -5px rgba(15,23,42,0.12), 0 8px 10px -6px rgba(15,23,42,0.04)',
      },
    },
  },
  plugins: [],
};
