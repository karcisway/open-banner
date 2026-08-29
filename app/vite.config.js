import { defineConfig } from 'vite'
import { svelte } from '@sveltejs/vite-plugin-svelte'

const BRIDGE = process.env.OB_BRIDGE || 'http://localhost:8791'

/**
 * engine.js wires every listener imperatively against ids that the Svelte
 * components render, and App.svelte calls initEngine() once on mount. Hot-
 * swapping a component would leave those listeners bound to nodes that are no
 * longer in the document, so anything but CSS asks for a full reload — still
 * instant, and never a half-rewired editor.
 */
function fullReloadForLogic() {
  return {
    name: 'ob-full-reload',
    handleHotUpdate({ file, server }) {
      if (file.endsWith('.css')) return
      server.ws.send({ type: 'full-reload', path: '*' })
      return []
    },
  }
}

// Builds straight into ../ (ads-skill/open-banner/), overwriting the legacy
// index.html in place with relative asset paths so server.mjs's static
// handler needs zero changes. emptyOutDir stays false — that directory also
// holds server.mjs, mcp-server.mjs, templates/, etc.
export default defineConfig({
  plugins: [svelte(), fullReloadForLogic()],
  base: './',
  build: {
    outDir: '../',
    emptyOutDir: false,
  },
  server: {
    port: 5173,
    strictPort: true,
    open: true,
    // everything the editor talks to lives on the bridge server: JSON API, the
    // SSE live-reload stream, and the ad files the preview iframe loads
    proxy: {
      '/api': { target: BRIDGE, changeOrigin: false },
      '/ads': { target: BRIDGE, changeOrigin: false },
      '/ads-skill': { target: BRIDGE, changeOrigin: false },
      '/google-ads': { target: BRIDGE, changeOrigin: false },
    },
  },
})
