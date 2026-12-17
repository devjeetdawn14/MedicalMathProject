import { defineConfig } from 'vite';

export default defineConfig({
  base: '/rtstruct-workstation/',
  resolve: {
    alias: {
      events: 'events/'
    }
  },

  server: {
    host: '127.0.0.1'
  },

  optimizeDeps: {
    exclude: [
      '@cornerstonejs/dicom-image-loader'
    ],

    include: [
      '@cornerstonejs/core',
      '@cornerstonejs/tools',
      'dicom-parser',
      'events',
      'loglevel',
      'comlink',

      '@cornerstonejs/codec-charls/decodewasmjs',
      '@cornerstonejs/codec-libjpeg-turbo-8bit/decodewasmjs',
      '@cornerstonejs/codec-libjxl/decodewasmjs',
      '@cornerstonejs/codec-openjpeg/decodewasmjs',
      '@cornerstonejs/codec-openjph/wasmjs'
    ]
  },

  worker: {
    format: 'es'
  },

  assetsInclude: ['**/*.wasm'],

  build: {
    outDir: '../../frontend/rtstruct-workstation',
    emptyOutDir: true,
    commonjsOptions: {
      transformMixedEsModules: true
    }
  }
});
