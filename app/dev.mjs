#!/usr/bin/env node
// One command for the two processes the editor needs in development: the
// bridge server (file writes, assets, SSE) and Vite with HMR in front of it.
// Either one dying takes the other down, so there are never orphan ports.

import { spawn } from 'node:child_process'
import net from 'node:net'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const here = path.dirname(fileURLToPath(import.meta.url))
const port = process.argv.find((a) => a.startsWith('--port='))?.slice(7) || '8791'
// vite's own bin is a plain JS file — run it with this node, which avoids the
// shell (npx.cmd is not spawnable without one on Windows)
const viteBin = path.join(here, 'node_modules', 'vite', 'bin', 'vite.js')

function portIsOpen(value) {
  return new Promise((resolve) => {
    const socket = net.createConnection({ host: '127.0.0.1', port: Number(value) })
    socket.once('connect', () => { socket.destroy(); resolve(true) })
    socket.once('error', () => { socket.destroy(); resolve(false) })
  })
}

const kids = []
if (await portIsOpen(port)) {
  console.log(`bridge already running on ${port}; reusing it`)
} else {
  kids.push(spawn(process.execPath, [path.join(here, '..', 'server.mjs'), `--port=${port}`], { stdio: 'inherit' }))
}
kids.push(spawn(process.execPath, [viteBin], {
  stdio: 'inherit',
  cwd: here,
  env: { ...process.env, OB_BRIDGE: `http://localhost:${port}` },
}))

let closing = false
const shutdown = (code = 0) => {
  if (closing) return
  closing = true
  for (const kid of kids) { try { kid.kill() } catch {} }
  process.exit(code)
}

for (const kid of kids) kid.on('exit', (code) => shutdown(code ?? 0))
process.on('SIGINT', () => shutdown(0))
process.on('SIGTERM', () => shutdown(0))
