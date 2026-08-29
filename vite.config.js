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

// The root is the Vite project. Production output goes to dist/ so the source
// tree can also keep server.mjs, mcp-server.mjs, templates/, and src/ beside it.
export default defineConfig({
  plugins: [svelte(), fullReloadForLogic()],
  base: './',
  build: {
    outDir: 'dist',
    emptyOutDir: true,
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
      '/templates': { target: BRIDGE, changeOrigin: false },
      '/.shots': { target: BRIDGE, changeOrigin: false },
    },
  },
})
