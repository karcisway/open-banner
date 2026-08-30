import { defineConfig } from 'vite'
import { svelte } from '@sveltejs/vite-plugin-svelte'

const BRIDGE = process.env.OB_BRIDGE || 'http://localhost:8791'
const VITE_PORT = Number(process.env.OB_VITE_PORT) || 5173

function openBannerIdentity() {
  return {
    name: 'ob-identity',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        res.setHeader('x-openbanner', 'open-banner')
        res.setHeader('x-openbanner-role', 'vite')
        if (req.method === 'POST' && req.url === '/__openbanner_shutdown') {
          res.statusCode = 200
          res.end('restarting\n')
          setImmediate(() => server.close())
          return
        }
        next()
      })
    },
  }
}

/**
 * Svelte components use Vite's normal HMR path. The editor engine is
 * imperative, so Svelte updates also emit a small custom event; App.svelte
 * disposes and rebinds the engine after the component DOM has been patched.
 * Runtime JavaScript still gets a full reload because it can change the
 * editor model itself.
 */
function fullReloadForLogic() {
  return {
    name: 'ob-full-reload',
    handleHotUpdate({ file, server }) {
      if (file.endsWith('.css')) return
      if (file.endsWith('.svelte')) {
        server.ws.send({
          type: 'custom',
          event: 'open-banner:svelte-update',
          data: { file },
        })
        return
      }
      server.ws.send({ type: 'full-reload', path: '*' })
      return []
    },
  }
}

// The root is the Vite project. Production output goes to dist/ so the source
// tree can also keep server.mjs, mcp-server.mjs, templates/, and src/ beside it.
export default defineConfig({
  plugins: [openBannerIdentity(), svelte(), fullReloadForLogic()],
  base: './',
  build: {
    outDir: 'dist',
    emptyOutDir: true,
  },
  server: {
    port: VITE_PORT,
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
