import { defineConfig } from 'vite'
import { svelte } from '@sveltejs/vite-plugin-svelte'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const projectRoot = path.dirname(fileURLToPath(import.meta.url))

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

function staticCreativeAssets() {
  return {
    name: 'open-banner-static-creatives',
    apply: 'build',
    generateBundle() {
      const root = path.join(projectRoot, 'templates')
      const templates = []
      const walk = (dir, relative = '') => {
        const files = []
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          if (entry.name.startsWith('.')) continue
          const full = path.join(dir, entry.name)
          const rel = path.posix.join(relative, entry.name)
          if (entry.isDirectory()) files.push(...walk(full, rel))
          else files.push({ full, rel })
        }
        return files
      }

      for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
        if (!entry.isDirectory() || entry.name.startsWith('.')) continue
        const dir = path.join(root, entry.name)
        const files = walk(dir)
        let meta = {}
        try { meta = JSON.parse(fs.readFileSync(path.join(dir, 'meta.json'), 'utf8')) } catch {}
        const htmlFiles = files.filter(({ rel }) => /\.html?$/i.test(rel))
        const totalBytes = files.reduce((sum, file) => sum + fs.statSync(file.full).size, 0)
        templates.push({
          name: entry.name,
          label: meta.label || entry.name,
          description: meta.description || '',
          preview: `/templates/${entry.name}/${meta.preview || '300x250.html'}`,
          sizes: htmlFiles.map(({ rel }) => rel.replace(/\.html?$/i, '')).sort(),
          bytes: totalBytes,
          files: files.filter(({ rel }) => rel !== 'meta.json').map(({ rel }) => rel),
          fileBytes: files.filter(({ rel }) => rel !== 'meta.json').map(({ full, rel }) => ({ rel, bytes: fs.statSync(full).size })),
          assets: files
            .filter(({ rel }) => /\.(png|jpe?g|webp|gif|svg|avif|mp4|webm|txt|csv|json)$/i.test(rel) && rel !== 'meta.json')
            .map(({ rel }) => ({ path: rel, bytes: fs.statSync(path.join(dir, rel)).size })),
        })
        for (const file of files) {
          this.emitFile({ type: 'asset', fileName: `templates/${entry.name}/${file.rel}`, source: fs.readFileSync(file.full) })
        }
      }

      templates.sort((a, b) => a.label.localeCompare(b.label))
      this.emitFile({
        type: 'asset',
        fileName: 'open-banner-manifest.json',
        source: JSON.stringify({ ok: true, version: 1, templates }, null, 2),
      })
    },
  }
}

// The root is the Vite project. Production output goes to dist/ so the source
// tree can also keep server.mjs, mcp-server.mjs, templates/, and src/ beside it.
export default defineConfig(({ isPreview }) => ({
  plugins: [openBannerIdentity(), svelte(), fullReloadForLogic(), staticCreativeAssets()],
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
    proxy: isPreview ? undefined : {
      '/api': { target: BRIDGE, changeOrigin: false },
      '/ads': { target: BRIDGE, changeOrigin: false },
      '/templates': { target: BRIDGE, changeOrigin: false },
      '/.shots': { target: BRIDGE, changeOrigin: false },
    },
  },
}))
