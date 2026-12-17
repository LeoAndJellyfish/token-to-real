import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

/**
 * Exclude bundled >25 MiB onnxruntime-web .wasm files that exceed EdgeOne Pages'
 * per-file limit; @huggingface/transformers configures ONNX_ENV.wasm.wasmPaths
 * to load the runtime from jsDelivr CDN at runtime.
 */
function omitOversizedOrtWasm(): Plugin {
  return {
    name: 'omit-oversized-ort-wasm',
    generateBundle(_options, bundle) {
      for (const fileName of Object.keys(bundle)) {
        if (/ort-wasm-.*\.wasm$/i.test(fileName)) {
          delete bundle[fileName];
        }
      }
    },
  };
}

export default defineConfig({
  base: (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env
    ?.EDGEONE_PREVIEW_ASSET_PREFIX,
  plugins: [react(), omitOversizedOrtWasm()],
  build: {
    target: 'esnext',
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (/[\\/]node_modules[\\/](react|react-dom|scheduler)[\\/]/.test(id)) {
            return 'react-vendor';
          }
          if (/[\\/]node_modules[\\/]lucide-react[\\/]/.test(id)) {
            return 'icons';
          }
          return undefined;
        },
      },
    },
  },
  worker: {
    format: 'es',
    plugins: () => [omitOversizedOrtWasm()],
  },
  optimizeDeps: {
    exclude: ['@huggingface/transformers'],
  },
});
