import { defineConfig } from 'tsdown'

export default defineConfig({
  entry: ['src/index.ts'],
  outDir: 'lib',
  format: ['esm'],
  platform: 'node',
  target: 'es2024',
  dts: false,
  clean: false,
  fixedExtension: false,
  // tsdown 0.23 deprecates `external`. neverBundle keeps every npm import
  // (Cordis, Schemastery, dsh-http-proxy) as a runtime import.
  deps: { neverBundle: true },
})
