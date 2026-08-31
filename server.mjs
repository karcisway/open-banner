#!/usr/bin/env node
// open-banner local bridge server.
// Serves the repo statically (like `python -m http.server`) so the editor can
// load ad files same-origin, and adds same-origin JSON endpoints for the things
// plain static-served JS cannot do: write real files, list/upload assets,
// call imagegen.mjs, render headless screenshots, weigh the export against the
// Google Ads size budget, and push live-reload events when an outside agent
// (the MCP server / ChatGPT) edits the creative under the editor.

import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { createServer } from 'node:http'
import {
  repoRoot, resolveSafe, toRepoPath, saveFile, budgetReport, buildAdZip,
  generateImage, screenshot, validateAd, preflightAd, listAds, listAssets, listTemplates, createAdFromTemplate, DEFAULT_BUDGET,
} from './lib.mjs'
import { presetsFor } from './src/lib/animations.mjs'

const port = Number(process.argv.find((a) => a.startsWith('--port='))?.slice(7)) || 8791
const identityHeaders = {
  'x-openbanner': 'open-banner',
  'x-openbanner-role': 'bridge',
}

const mime = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml', '.webp': 'image/webp', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
  '.mp4': 'video/mp4', '.webm': 'video/webm',
  '.md': 'text/plain; charset=utf-8',
}

async function readJsonBody(req) {
  const chunks = []
  for await (const chunk of req) chunks.push(chunk)
  const raw = Buffer.concat(chunks).toString('utf8')
  return raw ? JSON.parse(raw) : {}
}

function send(res, status, body, headers = {}) {
  res.writeHead(status, { ...headers, ...identityHeaders })
  res.end(body)
}

function sendJson(res, status, obj) {
  send(res, status, JSON.stringify(obj), { 'content-type': 'application/json; charset=utf-8' })
}

// --- live-reload channel ----------------------------------------------------
// The MCP server POSTs /api/notify after it writes a file; every open editor
// tab hears it on this SSE stream and offers to reload.

const clients = new Set()

function broadcast(event) {
  const payload = `data: ${JSON.stringify(event)}\n\n`
  for (const res of clients) { try { res.write(payload) } catch {} }
}

function handleEvents(req, res) {
  res.writeHead(200, {
    'content-type': 'text/event-stream',
    'cache-control': 'no-cache',
    connection: 'keep-alive',
    ...identityHeaders,
  })
  res.write('retry: 2000\n\n')
  clients.add(res)
  req.on('close', () => clients.delete(res))
}

// --- endpoints --------------------------------------------------------------

async function handleGenerate(req, res) {
  const body = await readJsonBody(req)
  try {
    const p = await generateImage(body)
    broadcast({ type: 'asset', path: p })
    sendJson(res, 200, { ok: true, path: p })
  } catch (err) {
    sendJson(res, 500, { ok: false, error: String(err.message || err) })
  }
}

async function handleSave(req, res) {
  const { path: relPath, content, encoding } = await readJsonBody(req)
  if (!relPath || content == null) return sendJson(res, 400, { ok: false, error: 'path and content are required' })
  try {
    const p = await saveFile(relPath, content, encoding || 'utf8')
    sendJson(res, 200, { ok: true, path: p })
  } catch (err) {
    sendJson(res, 400, { ok: false, error: String(err.message || err) })
  }
}

async function handleUpload(req, res) {
  const { path: relPath, dataBase64 } = await readJsonBody(req)
  if (!relPath || !dataBase64) return sendJson(res, 400, { ok: false, error: 'path and dataBase64 are required' })
  try {
    const p = await saveFile(relPath, dataBase64, 'base64')
    broadcast({ type: 'asset', path: p })
    sendJson(res, 200, { ok: true, path: p })
  } catch (err) {
    sendJson(res, 400, { ok: false, error: String(err.message || err) })
  }
}

async function handleBudget(res, url) {
  try {
    const dir = resolveSafe(url.searchParams.get('dir') || '')
    const limit = Number(url.searchParams.get('limit')) || DEFAULT_BUDGET
    const usedOnly = url.searchParams.get('all') !== '1'
    sendJson(res, 200, { ok: true, ...await budgetReport(dir, { limit, usedOnly }) })
  } catch (err) {
    sendJson(res, 400, { ok: false, error: String(err.message || err) })
  }
}

async function handleAssets(res, url) {
  try {
    const dir = resolveSafe(url.searchParams.get('dir') || '')
    sendJson(res, 200, { ok: true, assets: await listAssets(dir) })
  } catch (err) {
    sendJson(res, 400, { ok: false, error: String(err.message || err) })
  }
}

async function handleScreenshot(req, res) {
  const body = await readJsonBody(req)
  const { path: adPath, width = 300, height = 250, delayMs = 1500 } = body
  if (!adPath) return sendJson(res, 400, { ok: false, error: 'path is required' })
  const out = body.out || `/.shots/${path.basename(adPath, path.extname(adPath))}-${width}x${height}.png`
  try {
    const p = await screenshot({
      url: `http://localhost:${port}${adPath}`,
      out, width, height, delayMs,
    })
    sendJson(res, 200, { ok: true, path: p })
  } catch (err) {
    sendJson(res, 500, { ok: false, error: String(err.message || err) })
  }
}

async function handleValidate(res, url) {
  try {
    const dir = resolveSafe(url.searchParams.get('dir') || '')
    const delayMs = Math.max(0, Number(url.searchParams.get('delayMs')) || 100)
    const tolerance = Math.max(0, Number(url.searchParams.get('tolerance')) || 1)
    const minFontSize = Math.max(1, Number(url.searchParams.get('minFontSize')) || 10)
    const minLineHeight = Math.max(1, Number(url.searchParams.get('minLineHeight')) || 8)
    const motionSampleStepMs = Math.max(50, Number(url.searchParams.get('motionSampleStepMs')) || 250)
    const requestedRandomSamples = Number(url.searchParams.get('randomMotionSamples'))
    const randomMotionSamples = Number.isFinite(requestedRandomSamples) ? Math.max(0, Math.round(requestedRandomSamples)) : 5
    sendJson(res, 200, { ok: true, ...await validateAd(dir, {
      delayMs,
      tolerance,
      minFontSize,
      minLineHeight,
      motionSampleStepMs,
      randomMotionSamples,
      baseUrl: 'http://localhost:' + port,
    }) })
  } catch (err) {
    sendJson(res, 400, { ok: false, error: String(err.message || err) })
  }
}

async function handlePreflight(res, url) {
  try {
    const dir = resolveSafe(url.searchParams.get('dir') || '')
    const delayMs = Math.max(0, Number(url.searchParams.get('delayMs')) || 100)
    const tolerance = Math.max(0, Number(url.searchParams.get('tolerance')) || 1)
    sendJson(res, 200, { ok: true, ...await preflightAd(dir, {
      delayMs,
      tolerance,
      baseUrl: 'http://localhost:' + port,
    }) })
  } catch (err) {
    sendJson(res, 400, { ok: false, error: String(err.message || err) })
  }
}

async function handleNewAd(req, res) {
  const { template, name } = await readJsonBody(req)
  try {
    const created = await createAdFromTemplate(template, name)
    broadcast({ type: 'ad-created', ...created })
    sendJson(res, 200, { ok: true, ...created })
  } catch (err) {
    sendJson(res, 400, { ok: false, error: String(err.message || err) })
  }
}

async function handleExportZip(res, url) {
  let dir
  try { dir = resolveSafe(url.searchParams.get('dir') || '') } catch { return send(res, 400, 'invalid dir') }
  const usedOnly = url.searchParams.get('all') !== '1'
  try {
    const quality = await validateAd(dir, { baseUrl: 'http://localhost:' + port })
    if (!quality.pass) return sendJson(res, 422, { ok: false, reason: 'quality check failed', quality })
    const { zip } = await buildAdZip(dir, { usedOnly })
    send(res, 200, zip, {
      'content-type': 'application/zip',
      'content-disposition': `attachment; filename="${path.basename(dir)}.zip"`,
    })
  } catch {
    send(res, 404, 'directory not found')
  }
}

async function handleStatic(res, pathname) {
  let full
  try {
    const decoded = decodeURIComponent(pathname)
    if (decoded === '/' || decoded === '/index.html') full = path.join(repoRoot, 'dist', 'index.html')
    else if (decoded.startsWith('/assets/')) {
      const distRoot = path.resolve(repoRoot, 'dist')
      const candidate = path.resolve(distRoot, decoded.slice(1))
      if (candidate !== distRoot && !candidate.startsWith(distRoot + path.sep)) throw new Error('path escapes dist')
      full = candidate
    }
    else full = resolveSafe(decoded)
  } catch { return send(res, 403, 'forbidden') }
  try {
    const data = await readFile(full)
    send(res, 200, data, { 'content-type': mime[path.extname(full).toLowerCase()] || 'application/octet-stream' })
  } catch {
    send(res, 404, 'not found')
  }
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost')
  try {
    if (req.method === 'POST' && url.pathname === '/__openbanner_shutdown') {
      send(res, 200, 'restarting\n')
      setImmediate(() => {
        for (const client of clients) { try { client.end() } catch {} }
        server.close(() => process.exit(0))
      })
      return
    }
    if (req.method === 'POST') {
      switch (url.pathname) {
        case '/api/generate': return await handleGenerate(req, res)
        case '/api/save': return await handleSave(req, res)
        case '/api/upload': return await handleUpload(req, res)
        case '/api/screenshot': return await handleScreenshot(req, res)
        case '/api/new-ad': return await handleNewAd(req, res)
        case '/api/notify': {
          broadcast(await readJsonBody(req))
          return sendJson(res, 200, { ok: true })
        }
      }
    }
    if (req.method === 'GET') {
      switch (url.pathname) {
        case '/api/events': return handleEvents(req, res)
        case '/api/budget': return await handleBudget(res, url)
        case '/api/assets': return await handleAssets(res, url)
        case '/api/preflight': return await handlePreflight(res, url)
        case '/api/validate': return await handleValidate(res, url)
        case '/api/ads': return sendJson(res, 200, { ok: true, ads: await listAds() })
        case '/api/templates': return sendJson(res, 200, { ok: true, templates: await listTemplates() })
        case '/api/animations':
          return sendJson(res, 200, { ok: true, in: presetsFor('in'), out: presetsFor('out'), amb: presetsFor('amb') })
        case '/api/export-zip': return await handleExportZip(res, url)
      }
      return await handleStatic(res, url.pathname)
    }
    send(res, 405, 'method not allowed')
  } catch (err) {
    sendJson(res, 500, { ok: false, error: String(err && err.message || err) })
  }
})

server.listen(port, () => {
  console.log(`open-banner serving ${repoRoot} at http://localhost:${port}/`)
  console.log(`  budget default: ${DEFAULT_BUDGET} bytes (Google Ads HTML5 cap)`)
  console.log(`  MCP server: node ${toRepoPath(path.join(repoRoot, 'mcp-server.mjs')).slice(1)}`)
})
