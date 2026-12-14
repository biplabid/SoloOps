import { build } from 'esbuild';

/**
 * Two entry points: the server, and the migrator so it can run as a Cloud Run
 * job or a pre-deploy step from the same image.
 */
await build({
  entryPoints: { index: 'src/index.ts', migrate: 'src/db/migrate.ts' },
  outdir: 'dist',
  bundle: true,
  platform: 'node',
  target: 'node20',
  format: 'esm',
  sourcemap: true,
  external: [
    // pg loads an optional native client through a dynamic require.
    'pg-native',
    // The development-only log transport. Externalising it is necessary but
    // not sufficient on its own - see SOLOOPS_BUNDLED below.
    'pino-pretty',
  ],
  define: {
    // Any pino transport spawns a worker thread, and pino locates its own
    // worker shim relative to its on-disk package (`<pino>/lib/worker.js`).
    // Once pino is inlined here that path becomes `dist/lib/worker.js`, which
    // does not exist: the worker throws MODULE_NOT_FOUND on a thread with no
    // handler, and the process exits with status 0 and no output at all. The
    // logger reads this flag and skips transports entirely in the bundle.
    // `npm run dev` runs from source through tsx, where they work normally.
    'process.env.SOLOOPS_BUNDLED': '"1"',
  },
  banner: {
    js: [
      "import{createRequire as __cr}from'module';",
      "import{fileURLToPath as __ftp}from'url';",
      "import{dirname as __dn}from'path';",
      'const require=__cr(import.meta.url);',
      // Some CJS dependencies still reference these; without them the bundle
      // throws ReferenceError at runtime rather than at build time.
      'const __filename=__ftp(import.meta.url);',
      'const __dirname=__dn(__filename);',
    ].join(''),
  },
  logLevel: 'info',
});
