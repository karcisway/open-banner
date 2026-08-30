#!/usr/bin/env node
// One command for the two processes the editor needs in development: the
// bridge server (file writes, assets, SSE) and Vite with HMR in front of it.
// Either one dying takes the other down, so there are never orphan ports.

import { spawn } from 'node:child_process'
import net from 'node:net'
import http from 'node:http'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const here = path.dirname(fileURLToPath(import.meta.url))
const OPEN_BANNER_HEADER = 'x-openbanner'
const OPEN_BANNER_VALUE = 'open-banner'
const LOOPBACK_HOSTS = ['127.0.0.1', '::1']
const bridgeStartPort = readPort('--port=', 8791)
const viteStartPort = readPort('--vite-port=', 5173)
// vite's own bin is a plain JS file — run it with this node, which avoids the
// shell (npx.cmd is not spawnable without one on Windows)
const viteBin = path.join(here, 'node_modules', 'vite', 'bin', 'vite.js')

function readPort(flag, fallback) {
  const raw = process.argv.find((a) => a.startsWith(flag))?.slice(flag.length)
  const value = raw == null || raw === '' ? fallback : Number(raw)
  if (!Number.isInteger(value) || value < 1 || value > 65535) {
    throw new Error(`${flag.slice(0, -1)} must be an integer between 1 and 65535`)
  }
  return value
}

function tcpHostIsOpen(value, host) {
  return new Promise((resolve) => {
    const socket = net.createConnection({ host, port: value })
    let settled = false
    const finish = (open) => {
      if (settled) return
      settled = true
      socket.destroy()
      resolve(open)
    }
    socket.setTimeout(700, () => finish(true))
    socket.once('connect', () => finish(true))
    socket.once('error', (err) => finish(![
      'ECONNREFUSED', 'EHOSTUNREACH', 'ENETUNREACH', 'EADDRNOTAVAIL', 'ENETDOWN',
    ].includes(err.code)))
  })
}

async function tcpPortIsOpen(value) {
  const results = await Promise.all(LOOPBACK_HOSTS.map((host) => tcpHostIsOpen(value, host)))
  return results.some(Boolean)
}

function identifyHost(value, host) {
  return new Promise((resolve) => {
    const req = http.get({
      host,
      port: value,
      path: '/',
      headers: { connection: 'close' },
    }, (res) => {
      const marker = String(res.headers[OPEN_BANNER_HEADER] || '').toLowerCase()
      const role = String(res.headers['x-openbanner-role'] || '').toLowerCase()
      res.resume()
      resolve({ connected: true, owned: marker === OPEN_BANNER_VALUE, role, host })
    })
    req.setTimeout(1000, () => req.destroy())
    req.once('error', () => resolve({ connected: false, owned: false, role: '', host }))
  })
}

async function identifyPort(value) {
  for (const host of LOOPBACK_HOSTS) {
    const result = await identifyHost(value, host)
    if (result.connected) return result
  }
  return { connected: false, owned: false, role: '', host: null }
}

async function inspectPort(value) {
  if (!await tcpPortIsOpen(value)) return { inUse: false, owned: false, role: '' }
  return { inUse: true, ...await identifyPort(value) }
}

function requestShutdown(value, host) {
  return new Promise((resolve) => {
    const req = http.request({
      host,
      port: value,
      path: '/__openbanner_shutdown',
      method: 'POST',
      headers: { connection: 'close' },
    }, (res) => {
      res.resume()
      resolve(true)
    })
    req.setTimeout(1000, () => req.destroy())
    req.once('error', () => resolve(false))
    req.end()
  })
}

async function waitForPortFree(value, timeoutMs = 3000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (!await tcpPortIsOpen(value)) return true
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  return !await tcpPortIsOpen(value)
}

async function choosePort(start, label, reserved = new Set()) {
  for (let value = start; value <= 65535; value += 1) {
    if (reserved.has(value)) {
      console.log(`${label} port ${value} is reserved by this OpenBanner run; trying ${value + 1}`)
      continue
    }
    const state = await inspectPort(value)
    if (!state.inUse) return value

    if (!state.owned) {
      console.log(`${label} port ${value} is already in use; trying ${value + 1}`)
      continue
    }

    console.log(`restarting the existing OpenBanner ${label.toLowerCase()} on ${value}`)
    await requestShutdown(value, state.host)
    if (await waitForPortFree(value)) return value
    console.warn(`could not stop OpenBanner on ${value}; trying ${value + 1}`)
  }
  throw new Error(`no available ${label.toLowerCase()} port from ${start}`)
}

const reservedPorts = new Set()
const bridgePort = await choosePort(bridgeStartPort, 'bridge', reservedPorts)
reservedPorts.add(bridgePort)
const vitePort = await choosePort(viteStartPort, 'Vite', reservedPorts)
const kids = []
kids.push(spawn(process.execPath, [path.join(here, 'server.mjs'), `--port=${bridgePort}`], { stdio: 'inherit' }))
kids.push(spawn(process.execPath, [viteBin, `--port=${vitePort}`], {
  stdio: 'inherit',
  cwd: here,
  env: { ...process.env, OB_BRIDGE: `http://localhost:${bridgePort}`, OB_VITE_PORT: String(vitePort) },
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
