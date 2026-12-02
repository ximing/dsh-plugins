import { defineConfig } from 'tsdown'

/** Only the shared module-table identities this bundle may require. */
const EXTERNAL = new Set(['react', 'react/jsx-runtime'])

export default defineConfig([
  {
    entry: { index: 'src/index.ts' },
    outDir: 'lib',
    format: ['esm'],
    platform: 'node',
    target: 'es2024',
    dts: false,
    clean: false,
    fixedExtension: false,
    deps: { neverBundle: true },
  },
  {
    entry: { client: 'src/client/index.tsx' },
    outDir: 'lib',
    format: ['cjs'],
    platform: 'browser',
    // tsdown 0.23 warns that CJS always targets node and ignores the
    // top-level `platform`. This restores browser resolution for the bundle.
    inputOptions: { platform: 'browser' },
    target: 'es2024',
    dts: false,
    clean: false,
    fixedExtension: false,
    sourcemap: true,
    tsconfig: 'tsconfig.client.json',
    deps: {
      neverBundle: [...EXTERNAL],
      alwaysBundle: (id: string) => !EXTERNAL.has(id),
    },
    outputOptions: {
      entryFileNames: 'client.js',
      chunkFileNames: 'client.[name].js',
      banner: 'window.__ModuleLoader__.load({ id: "@dsh-mod/model-proxy", factory: (require) => {',
      intro: 'var module = { exports: {} }; var exports = module.exports;',
      footer: 'return module.exports; } });',
    },
  },
])
