// Shared, dependency-free helpers used by both the HTTP bridge (server.mjs)
// and the MCP server (mcp-server.mjs): safe path resolution, the shippable-file
// scanner, the budget calculator, the store-only ZIP writer, headless-Chrome
// screenshots, and the imagegen bridge.

import { readFile, writeFile, mkdir, readdir, stat } from 'node:fs/promises'
import { spawn } from 'node:child_process'
import path from 'node:path'
import os from 'node:os'
import { fileURLToPath } from 'node:url'
import { applyStateToHtml, emptyState, readStateFromHtml } from './src/lib/emit.mjs'
import {
  MIN_TEXT_GAP_PX,
  MOTION_SAMPLE_STEP_MS,
  RANDOM_MOTION_SAMPLE_COUNT,
  analyzePreflightCollisions,
  textFrameMarginForSize,
} from './src/lib/quality.mjs'

export const here = path.dirname(fileURLToPath(import.meta.url))
export const repoRoot = path.resolve(here)

/** Google Ads / DV360 hard cap for a single HTML5 creative bundle. */
export const DEFAULT_BUDGET = 150 * 1024

export function resolveSafe(relPath) {
  const p = path.resolve(repoRoot, '.' + path.posix.normalize('/' + String(relPath).replace(/\\/g, '/')))
  if (p !== repoRoot && !p.startsWith(repoRoot + path.sep)) throw new Error('path escapes repo root')
  return p
}

export function toRepoPath(abs) {
  return '/' + path.relative(repoRoot, abs).replace(/\\/g, '/')
}

// --- file walking -----------------------------------------------------------

export async function walk(dir, base = dir) {
  const entries = await readdir(dir, { withFileTypes: true })
  const files = []
  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) files.push(...await walk(full, base))
    else if (entry.isFile()) files.push({ full, name: path.relative(base, full).replace(/\\/g, '/') })
  }
  return files
}

const NEVER_SHIP = /\.(md|map)$/i
const ASSET_REF = /(?:src|href|data-src|poster)\s*=\s*["']([^"']+)["']|url\(\s*["']?([^"')]+)["']?\s*\)|["']([^"']+\.(?:png|jpe?g|webp|gif|svg|avif|mp4|webm|woff2?|ttf|otf|json|css|js))["']/gi

function refsIn(text) {
  const out = new Set()
  for (const m of text.matchAll(ASSET_REF)) {
    const ref = m[1] || m[2] || m[3]
    if (!ref) continue
    if (/^(https?:|data:|#|mailto:|\/\/)/i.test(ref)) continue
    out.add(ref.split('?')[0].split('#')[0])
  }
  return out
}

/**
 * The files an upload actually needs: every .html in the creative directory
 * plus the transitive closure of what those files reference. Anything not
 * reachable (unused art, old variants, notes) is left out of the bundle.
 */
export async function collectShippable(dir, { usedOnly = true } = {}) {
  const all = await walk(dir)
  const shippable = all.filter((f) => !NEVER_SHIP.test(f.name))
  if (!usedOnly) return shippable

  const byName = new Map(shippable.map((f) => [f.name, f]))
  const keep = new Set()
  const queue = []
  for (const f of shippable) if (/\.html?$/i.test(f.name)) { keep.add(f.name); queue.push(f) }
  if (!queue.length) return shippable // not a creative dir shaped like we expect — ship everything

  while (queue.length) {
    const file = queue.shift()
    if (!/\.(html?|css|js|json)$/i.test(file.name)) continue
    let text = ''
    try { text = await readFile(file.full, 'utf8') } catch { continue }
    const fromDir = path.posix.dirname(file.name)
    for (const ref of refsIn(text)) {
      const resolved = path.posix.normalize(path.posix.join(fromDir === '.' ? '' : fromDir, ref)).replace(/^\.\//, '')
      const hit = byName.get(resolved)
      if (hit && !keep.has(resolved)) { keep.add(resolved); queue.push(hit) }
    }
  }
  return shippable.filter((f) => keep.has(f.name))
}

/** Editor-only state lives in the on-disk HTML so a save can be re-edited; it
 *  has no business in an upload. */
export function stripEditorState(html) {
  return html
    .replace(/[ \t]*<script[^>]*id=["']open-banner-state["'][\s\S]*?<\/script>\r?\n?/gi, '')
    .replace(/[ \t]*<style[^>]*id=["']editor-live["'][\s\S]*?<\/style>\r?\n?/gi, '')
}

export async function budgetReport(dir, { limit = DEFAULT_BUDGET, usedOnly = true } = {}) {
  const shipped = await collectShippable(dir, { usedOnly })
  const files = []
  for (const f of shipped) {
    let bytes
    if (/\.html?$/i.test(f.name)) bytes = Buffer.byteLength(stripEditorState(await readFile(f.full, 'utf8')), 'utf8')
    else bytes = (await stat(f.full)).size
    files.push({ path: f.name, bytes })
  }
  files.sort((a, b) => b.bytes - a.bytes)
  const total = files.reduce((sum, f) => sum + f.bytes, 0)
  const excluded = (await walk(dir))
    .filter((f) => !shipped.some((s) => s.name === f.name))
    .map((f) => f.name)
  return {
    directory: toRepoPath(dir),
    limit, total, remaining: limit - total,
    pct: Math.round((total / limit) * 1000) / 10,
    fileCount: files.length,
    pass: total <= limit,
    files, excluded,
  }
}

// --- store-only ZIP ---------------------------------------------------------

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[n] = c >>> 0
  }
  return table
})()

function crc32(buf) {
  let c = 0xffffffff
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

export function buildZip(entries) {
  const localParts = []
  const centralParts = []
  let offset = 0
  for (const { name, data } of entries) {
    const nameBuf = Buffer.from(name, 'utf8')
    const crc = crc32(data)
    const localHeader = Buffer.alloc(30)
    localHeader.writeUInt32LE(0x04034b50, 0)
    localHeader.writeUInt16LE(20, 4)
    localHeader.writeUInt16LE(0, 6)
    localHeader.writeUInt16LE(0, 8)
    localHeader.writeUInt16LE(0, 10)
    localHeader.writeUInt16LE(0x21, 12)
    localHeader.writeUInt32LE(crc, 14)
    localHeader.writeUInt32LE(data.length, 18)
    localHeader.writeUInt32LE(data.length, 22)
    localHeader.writeUInt16LE(nameBuf.length, 26)
    localHeader.writeUInt16LE(0, 28)
    localParts.push(localHeader, nameBuf, data)

    const centralHeader = Buffer.alloc(46)
    centralHeader.writeUInt32LE(0x02014b50, 0)
    centralHeader.writeUInt16LE(20, 4)
    centralHeader.writeUInt16LE(20, 6)
    centralHeader.writeUInt16LE(0, 8)
    centralHeader.writeUInt16LE(0, 10)
    centralHeader.writeUInt16LE(0, 12)
    centralHeader.writeUInt16LE(0x21, 14)
    centralHeader.writeUInt32LE(crc, 16)
    centralHeader.writeUInt32LE(data.length, 20)
    centralHeader.writeUInt32LE(data.length, 24)
    centralHeader.writeUInt16LE(nameBuf.length, 28)
    centralHeader.writeUInt16LE(0, 30)
    centralHeader.writeUInt16LE(0, 32)
    centralHeader.writeUInt16LE(0, 34)
    centralHeader.writeUInt16LE(0, 36)
    centralHeader.writeUInt32LE(0, 38)
    centralHeader.writeUInt32LE(offset, 42)
    centralParts.push(centralHeader, nameBuf)
    offset += localHeader.length + nameBuf.length + data.length
  }
  const centralStart = offset
  const central = Buffer.concat(centralParts)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(0, 4)
  end.writeUInt16LE(0, 6)
  end.writeUInt16LE(entries.length, 8)
  end.writeUInt16LE(entries.length, 10)
  end.writeUInt32LE(central.length, 12)
  end.writeUInt32LE(centralStart, 16)
  end.writeUInt16LE(0, 20)
  return Buffer.concat([...localParts, central, end])
}

export async function buildAdZip(dir, { usedOnly = true } = {}) {
  const files = await collectShippable(dir, { usedOnly })
  const entries = []
  for (const f of files) {
    const data = /\.html?$/i.test(f.name)
      ? Buffer.from(stripEditorState(await readFile(f.full, 'utf8')), 'utf8')
      : await readFile(f.full)
    entries.push({ name: f.name, data })
  }
  return { zip: buildZip(entries), entries }
}

// --- image generation (image-gen skill / ChatGPT OAuth) ---------------------

const imagegenCandidates = [
  path.join(os.homedir(), '.claude', 'skills', 'image-gen', 'scripts', 'imagegen.mjs'),
  path.join(repoRoot, '..', '..', 'skills', 'image-gen', 'scripts', 'imagegen.mjs'),
]

export async function findImagegen() {
  for (const c of imagegenCandidates) {
    try { await readFile(c); return c } catch {}
  }
  return null
}

function run(cmd, args, opts = {}) {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { cwd: repoRoot, ...opts })
    let stderr = '', stdout = ''
    child.stdout?.on('data', (d) => { stdout += d })
    child.stderr?.on('data', (d) => { stderr += d })
    child.on('close', (code) => resolve({ code, stdout, stderr }))
    child.on('error', (err) => resolve({ code: -1, stdout, stderr: String(err) }))
  })
}

export async function generateImage({ prompt, out, size, quality, background }) {
  if (!prompt || !out) throw new Error('prompt and out are required')
  const outPath = resolveSafe(out)
  const script = await findImagegen()
  if (!script) throw new Error('imagegen.mjs not found; is the image-gen skill installed?')
  await mkdir(path.dirname(outPath), { recursive: true })
  const args = [script, prompt, '-o', outPath]
  if (size) args.push('--size', size)
  if (quality) args.push('--quality', quality)
  if (background) args.push('--background', background)
  const { code, stderr } = await run(process.execPath, args)
  if (code !== 0) throw new Error(stderr.trim().slice(-800) || `imagegen exited ${code}`)
  return toRepoPath(outPath)
}

// --- screenshots (headless Chrome, no npm dependency) -----------------------

const chromeCandidates = process.platform === 'win32'
  ? [
      'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
      'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
      path.join(os.homedir(), 'AppData', 'Local', 'Google', 'Chrome', 'Application', 'chrome.exe'),
      'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
      'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    ]
  : process.platform === 'darwin'
    ? ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
       '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge']
    : ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/microsoft-edge']

export async function findChrome() {
  if (process.env.OPEN_BANNER_CHROME) return process.env.OPEN_BANNER_CHROME
  for (const c of chromeCandidates) {
    try { await stat(c); return c } catch {}
  }
  return null
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function waitForDevToolsPort(profile, timeoutMs = 15000) {
  const file = path.join(profile, 'DevToolsActivePort')
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      const [port] = (await readFile(file, 'utf8')).split('\n')
      if (port && port.trim()) return Number(port.trim())
    } catch {}
    await sleep(100)
  }
  throw new Error('headless Chrome did not report a debugging port')
}

/** Minimal CDP client over the WebSocket that ships with Node. */
function cdp(wsUrl) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl)
    let nextId = 1
    const pending = new Map()
    const waiters = []
    ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(ev.data)
      if (msg.id && pending.has(msg.id)) {
        const { ok, fail } = pending.get(msg.id)
        pending.delete(msg.id)
        msg.error ? fail(new Error(msg.error.message)) : ok(msg.result)
      } else if (msg.method) {
        for (const w of [...waiters]) {
          if (w.method === msg.method) { waiters.splice(waiters.indexOf(w), 1); w.ok(msg.params) }
        }
      }
    })
    ws.addEventListener('error', () => reject(new Error('could not open a CDP connection')))
    ws.addEventListener('open', () => resolve({
      send(method, params = {}) {
        const id = nextId++
        return new Promise((ok, fail) => {
          pending.set(id, { ok, fail })
          ws.send(JSON.stringify({ id, method, params }))
        })
      },
      once(method, timeoutMs = 10000) {
        return new Promise((ok) => {
          const waiter = { method, ok }
          waiters.push(waiter)
          setTimeout(() => {
            const i = waiters.indexOf(waiter)
            if (i !== -1) { waiters.splice(i, 1); ok(null) }
          }, timeoutMs)
        })
      },
      close: () => ws.close(),
    }))
  })
}

/**
 * Render a served ad at a given size to a PNG. `url` must point at the local
 * bridge server so the ad's own relative assets resolve, and `delayMs` lets the
 * entrance animations play out before the shot is taken.
 *
 * This drives Chrome over the DevTools protocol rather than `--screenshot`:
 * Windows clamps a headless window to roughly 500px, so a `--window-size` shot
 * of a 300x600 creative lays out at the wrong viewport and its `@media` rules
 * evaluate against the wrong aspect ratio. setDeviceMetricsOverride does not.
 */
export async function screenshot({ url, out, width = 300, height = 250, delayMs = 1200 }) {
  const chrome = await findChrome()
  if (!chrome) throw new Error('no Chrome/Edge binary found; set OPEN_BANNER_CHROME to one')
  const outPath = resolveSafe(out)
  await mkdir(path.dirname(outPath), { recursive: true })
  const profile = path.join(os.tmpdir(), 'open-banner-shot-' + process.pid + '-' + Date.now())
  await mkdir(profile, { recursive: true })

  const child = spawn(chrome, [
    '--headless=new', '--disable-gpu', '--hide-scrollbars', '--no-first-run',
    '--no-default-browser-check', '--disable-extensions', '--mute-audio',
    `--user-data-dir=${profile}`, '--remote-debugging-port=0', 'about:blank',
  ], { cwd: repoRoot, stdio: 'ignore' })

  try {
    const port = await waitForDevToolsPort(profile)
    const target = await (await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT' })).json()
    const client = await cdp(target.webSocketDebuggerUrl)
    await client.send('Page.enable')
    await client.send('Emulation.setDeviceMetricsOverride', {
      width, height, deviceScaleFactor: 1, mobile: false, screenWidth: width, screenHeight: height,
    })
    await client.send('Page.navigate', { url })
    await client.once('Page.loadEventFired')
    await sleep(Math.max(0, delayMs))
    const shot = await client.send('Page.captureScreenshot', {
      format: 'png',
      clip: { x: 0, y: 0, width, height, scale: 1 },
      captureBeyondViewport: false,
    })
    client.close()
    await writeFile(outPath, Buffer.from(shot.data, 'base64'))
    return toRepoPath(outPath)
  } finally {
    child.kill()
  }
}

async function adSizeFiles(dir) {
  const files = await walk(dir)
  const out = []
  for (const file of files) {
    if (!/\.html?$/i.test(file.name)) continue
    const html = await readFile(file.full, 'utf8')
    const metaTag = html.match(/<meta\b[^>]*\bname=["']ad\.size["'][^>]*>/i)?.[0] || ''
    const meta = metaTag.match(/width\s*=\s*(\d+)\s*,\s*height\s*=\s*(\d+)/i)
    const fallback = file.name.match(/(?:^|\/)(\d{2,4})x(\d{2,4})\.html?$/i)
    if (!meta && !fallback) continue
    const width = Number((meta || fallback)[1])
    const height = Number((meta || fallback)[2])
    out.push({ path: toRepoPath(file.full), width, height })
  }
  return out.sort((a, b) => a.path.localeCompare(b.path))
}

async function validationExpression() {
  if (document.fonts?.ready) await document.fonts.ready
  const settleStyle = document.createElement("style")
  settleStyle.textContent = "*, *::before, *::after { animation: none !important; transition: none !important; }"
  document.head.appendChild(settleStyle)
  await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))

  const scene = document.querySelector(".scene") || document.body
  const viewport = { left: 0, top: 0, right: innerWidth, bottom: innerHeight }
  const tolerance = Number(window.__openBannerValidationTolerance || 1)
  const minimumFontSize = Number(window.__openBannerMinimumTextSize || 10)
  const minimumLineHeight = Number(window.__openBannerMinimumLineHeight || 8)
  const minimumTextGap = Number(window.__openBannerMinimumTextGap || 4)
  const minimumTextFrameMargin = Number(window.__openBannerMinimumTextFrameMargin || 5)
  const motionSampleStep = Math.max(50, Number(window.__openBannerMotionSampleStep || 250))
  const randomMotionSamples = Math.max(0, Math.round(Number(window.__openBannerRandomMotionSamples || 5)))
  const state = (() => { try { return JSON.parse(document.getElementById("open-banner-state")?.textContent || "{}") } catch { return {} } })()
  const activeBreakpoint = innerHeight <= 100 ? "breakpoint1" : innerWidth / Math.max(1, innerHeight) <= .6 ? "breakpoint2" : "default"
  const sizeTimeline = state.timelineMode === "per-size" ? { ...(state.timeline || {}), ...(state.timelineBySize?.[innerWidth + "x" + innerHeight] || {}) } : (state.timeline || {})
  const timelineDuration = Math.max(1, Number(sizeTimeline.duration) || 8000)
  const stateSelectorFor = (el) => {
    if (!el || el === scene) return ".scene"
    const parts = []
    let node = el
    while (node && node !== scene) {
      const parent = node.parentElement
      if (!parent) break
      const index = [...parent.children].indexOf(node) + 1
      const firstClass = [...node.classList].find(Boolean)
      parts.unshift(node.tagName.toLowerCase() + (firstClass ? "." + firstClass : "") + ":nth-child(" + index + ")")
      node = parent
    }
    return ".scene > " + parts.join(" > " )
  }
  const timingFor = (el) => {
    const entry = state.overrides?.[activeBreakpoint]?.[stateSelectorFor(el)] || {}
    const startMs = Math.max(0, Math.min(timelineDuration - 1, Number(entry.startMs) || 0))
    const rawEnd = Number(entry.endMs)
    const endMs = Math.max(startMs + 1, Math.min(timelineDuration, Number.isFinite(rawEnd) ? rawEnd : timelineDuration))
    return { startMs, endMs }
  }

  const visible = (el) => {
    let node = el
    while (node && node !== document.documentElement) {
      const style = getComputedStyle(node)
      if (style.display === "none" || style.visibility === "hidden" || Number.parseFloat(style.opacity || "1") < 0.01) return false
      node = node.parentElement
    }
    const rect = el.getBoundingClientRect()
    return rect.width > 0.5 && rect.height > 0.5
  }

  const isAriaHidden = (el) => Boolean(el?.closest?.("[aria-hidden=\"true\"]"))
  let animatingLayers = new Set()
  let animatingTargets = new Set()
  const plainRect = (rect) => rect ? { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom, width: rect.width, height: rect.height } : null
  const textNodes = (el) => {
    const nodes = []
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
    let node = walker.nextNode()
    while (node) {
      if (node.nodeValue.trim() && visible(node.parentElement) && !isAriaHidden(node.parentElement)) nodes.push(node)
      node = walker.nextNode()
    }
    return nodes
  }
  const textRects = (el) => {
    const rects = []
    for (const node of textNodes(el)) {
      const range = document.createRange()
      range.selectNodeContents(node)
      for (const rect of range.getClientRects()) {
        if (rect.width > 0.5 && rect.height > 0.5) rects.push({ left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom, width: rect.width, height: rect.height })
      }
      range.detach()
    }
    return rects
  }
  const textMetrics = (el) => {
    const fontSizes = [], lineHeights = []
    for (const node of textNodes(el)) {
      const style = getComputedStyle(node.parentElement)
      const fontSize = Number.parseFloat(style.fontSize)
      if (Number.isFinite(fontSize)) fontSizes.push(fontSize)
      const range = document.createRange()
      range.selectNodeContents(node)
      for (const rect of range.getClientRects()) if (rect.height > 0.5) lineHeights.push(rect.height)
      range.detach()
    }
    return { minFontSize: fontSizes.length ? Math.min(...fontSizes) : null, minLineHeight: lineHeights.length ? Math.min(...lineHeights) : null }
  }

  const selectorForElement = (el) => {
    if (!el || el === scene) return ".scene"
    const parts = []
    let node = el
    while (node && node !== scene) {
      const parent = node.parentElement
      if (!parent) break
      const index = [...parent.children].indexOf(node) + 1
      const classes = [...node.classList].filter(Boolean).map((name) => "." + name).join("")
      parts.unshift(node.tagName.toLowerCase() + classes + ":nth-child(" + index + ")")
      node = parent
    }
    return ".scene > " + parts.join(" > ")
  }
  const selectorFor = (el) => selectorForElement(el)
  const fragmentsFor = (el, layerSelector) => {
    const grouped = new Map()
    for (const node of textNodes(el)) {
      const owner = node.parentElement
      const selector = selectorForElement(owner)
      const ownerStyle = getComputedStyle(owner)
      const independent = owner !== el && (["absolute", "fixed", "sticky"].includes(ownerStyle.position) || ownerStyle.transform !== "none" || owner.getAnimations().length > 0)
      if (!grouped.has(selector)) grouped.set(selector, { el: owner, rects: [], selector, layerSelector, independent, text: "" })
      const fragment = grouped.get(selector)
      fragment.text += " " + node.nodeValue.trim()
      const range = document.createRange()
      range.selectNodeContents(node)
      for (const rect of range.getClientRects()) {
        if (rect.width > 0.5 && rect.height > 0.5) fragment.rects.push({ left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom, width: rect.width, height: rect.height })
      }
      range.detach()
    }
    return [...grouped.values()].filter((fragment) => fragment.rects.length).map((fragment) => ({ ...fragment, layerRect: plainRect(el.getBoundingClientRect()), timing: timingFor(el), animating: animatingLayers.has(el) || animatingTargets.has(fragment.el), text: fragment.text.trim().slice(0, 140) }))
  }

  const clipRectsFor = (el) => {
    const clips = [viewport]
    let node = el.parentElement
    while (node) {
      const style = getComputedStyle(node)
      if (["hidden", "clip", "scroll", "auto"].includes(style.overflowX) || ["hidden", "clip", "scroll", "auto"].includes(style.overflowY)) {
        const rect = node.getBoundingClientRect()
        clips.push({ left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom })
      }
      node = node.parentElement
    }
    return clips
  }

  const cropFor = (layer) => {
    for (const rect of layer.rects) {
      for (const clip of clipRectsFor(layer.el)) {
        const sides = []
        if (rect.left < clip.left - tolerance) sides.push("left")
        if (rect.top < clip.top - tolerance) sides.push("top")
        if (rect.right > clip.right + tolerance) sides.push("right")
        if (rect.bottom > clip.bottom + tolerance) sides.push("bottom")
        if (sides.length) return { sides, rect, clip }
      }
    }
    const style = getComputedStyle(layer.el)
    const clippedOverflow = ["hidden", "clip", "scroll", "auto"].includes(style.overflowX) || ["hidden", "clip", "scroll", "auto"].includes(style.overflowY)
    if (clippedOverflow && (layer.el.scrollWidth > layer.el.clientWidth + tolerance || layer.el.scrollHeight > layer.el.clientHeight + tolerance)) {
      return { sides: [ ...(layer.el.scrollWidth > layer.el.clientWidth + tolerance ? ["right"] : []), ...(layer.el.scrollHeight > layer.el.clientHeight + tolerance ? ["bottom"] : []) ], rect: layer.el.getBoundingClientRect(), clip: layer.el.getBoundingClientRect() }
    }
    return null
  }

  const overlapFor = (left, right) => {
    for (const a of left.rects) for (const b of right.rects) {
      const box = { left: Math.max(a.left, b.left), top: Math.max(a.top, b.top), right: Math.min(a.right, b.right), bottom: Math.min(a.bottom, b.bottom) }
      box.width = box.right - box.left
      box.height = box.bottom - box.top
      if (box.width > tolerance && box.height > tolerance) return box
    }
    return null
  }

  const round = (value) => Math.round(value * 100) / 100
  const rectData = (rect) => rect ? { x: round(rect.left), y: round(rect.top), w: round(Number.isFinite(rect.width) ? rect.width : rect.right - rect.left), h: round(Number.isFinite(rect.height) ? rect.height : rect.bottom - rect.top), right: round(rect.right), bottom: round(rect.bottom) } : null
  const textGapFor = (left, right) => {
    let nearest = Infinity
    for (const leftRect of left.rects) for (const rightRect of right.rects) {
      const horizontal = Math.max(leftRect.left - rightRect.right, rightRect.left - leftRect.right, 0)
      const vertical = Math.max(leftRect.top - rightRect.bottom, rightRect.top - leftRect.bottom, 0)
      const distance = horizontal && vertical ? Math.hypot(horizontal, vertical) : Math.max(horizontal, vertical)
      nearest = Math.min(nearest, distance)
    }
    return Number.isFinite(nearest) ? nearest : null
  }

  const frameMarginIssues = (frame) => {
    const issues = []
    for (const fragment of frame.textFragments) {
      if (fragment.animating) continue
      for (const rect of fragment.rects) {
        const distances = {
          left: rect.left - viewport.left,
          top: rect.top - viewport.top,
          right: viewport.right - rect.right,
          bottom: viewport.bottom - rect.bottom,
        }
        const sides = Object.entries(distances)
          .filter(([, distance]) => distance < minimumTextFrameMargin)
          .map(([side]) => side)
        if (sides.length) {
          issues.push({
            type: "text-frame-margin",
            phase: frame.phase,
            time: frame.time,
            selector: fragment.selector,
            layerSelector: fragment.layerSelector,
            text: fragment.text,
            sides,
            minimum: minimumTextFrameMargin,
            distance: Math.min(...sides.map((side) => distances[side])),
            box: rectData(rect),
          })
          break
        }
      }
    }
    return issues
  }

  const unionRect = (rects) => rects.length ? rects.reduce((out, rect) => ({ left: Math.min(out.left, rect.left), top: Math.min(out.top, rect.top), right: Math.max(out.right, rect.right), bottom: Math.max(out.bottom, rect.bottom) }), { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity }) : null
  const visibleText = (root, stopOnly = false) => {
    const collect = (node) => {
      if (node.nodeType === Node.TEXT_NODE) return node.nodeValue || ""
      if (node.nodeType !== Node.ELEMENT_NODE) return ""
      if (node.tagName === "BR") return "\n"
      if (isAriaHidden(node)) return ""
      if (stopOnly && node !== root && node.closest("[data-ob-stop-frame=\"false\"]")) return ""
      if (node !== root && !visible(node)) return ""
      return [...node.childNodes].map(collect).join("")
    }
    return collect(root)
  }
  const capture = (phase, time = null) => {
    const textFragments = []
    const layers = [...scene.children].map((el) => {
      const isVisible = visible(el)
      const rects = isVisible ? textRects(el) : []
      const selector = selectorFor(el)
      if (isVisible && rects.length) textFragments.push(...fragmentsFor(el, selector))
      const contentRect = unionRect(rects)
      const tag = el.tagName.toLowerCase()
      const style = getComputedStyle(el)
      const zIndex = style.zIndex === "auto" ? null : Number(style.zIndex)
      const layerText = isVisible ? visibleText(el) : (el.textContent || "")
      const stopText = isVisible ? visibleText(el, true) : ""
      const metrics = rects.length ? textMetrics(el) : { minFontSize: null, minLineHeight: null }
      const box = rectData(el.getBoundingClientRect())
      return { el, rects, selector, tag, type: rects.length ? "text" : tag === "img" ? "image" : tag === "video" ? "video" : "layer", visible: isVisible, animating: animatingLayers.has(el), zIndex: Number.isFinite(zIndex) ? zIndex : null, text: layerText.replace(/\s+/g, " ").trim().slice(0, 140), stopText: stopText.replace(/\s+/g, " ").trim().slice(0, 140), minFontSize: metrics.minFontSize, minLineHeight: metrics.minLineHeight, x: box.x, y: box.y, w: box.w, h: box.h, box, contentBox: rectData(contentRect), phase, time }
    })
    return { phase, time, layers, textLayers: layers.filter((layer) => layer.visible && layer.rects.length), textFragments }
  }
  const baseline = capture("layout")
  const publicLayer = ({ el, rects, ...layer }) => layer
  const baselineFrameMarginIssues = frameMarginIssues(baseline)
  if (window.__openBannerPreflightOnly) return { width: innerWidth, height: innerHeight, activeBreakpoint, coordinateSpace: "ad-viewport-css-px", minimumTextGap, minimumTextFrameMargin, preflightFragments: baseline.textFragments.map(publicLayer), layers: baseline.layers.map(publicLayer), issues: baselineFrameMarginIssues, pass: baselineFrameMarginIssues.length === 0 }
  const requiredText = baseline.textLayers.filter((layer) => layer.stopText).map((layer) => ({ selector: layer.selector, text: layer.stopText }))
  settleStyle.remove()
  const readState = sizeTimeline
  const authoredDuration = Number(readState.duration) || 0
  const loopEnd = Number(readState.loopEnd) || 0
  const requestedLoops = Math.round(Number(readState.loops) || 0)
  const passes = loopEnd > 0 && authoredDuration > 0 ? Math.max(1, requestedLoops > 0 ? Math.min(requestedLoops, Math.floor(30000 / authoredDuration) || 1) : Math.floor(30000 / authoredDuration) || 1) : 1
  const motionLength = authoredDuration * passes
  const settledAt = Math.min(motionLength, loopEnd > 0 ? loopEnd : Math.max(0, authoredDuration - 1))
  const animations = [...document.getAnimations()]
  const animationNameOf = (animation) => String(animation.animationName || "")
  const isMotionAnimation = (animation) => {
    const name = animationNameOf(animation)
    const timing = animation.effect?.getTiming?.() || {}
    const iterations = Number(timing.iterations)
    return Boolean(name && name !== "none" && !/(?:show|hide|pulse)$/i.test(name) && Number.isFinite(iterations))
  }
  const isEntranceAnimation = (animation) => {
    const name = animationNameOf(animation)
    return /(?:-in|^strip-in$|^chat-(?:rise|pop)$)/i.test(name)
  }
  const ownerLayer = (target) => target?.closest?.(".scene > *") || null
  const animationEndTime = (animation) => {
    const timing = animation.effect?.getTiming?.() || {}
    const delay = Number(timing.delay) || 0
    const duration = Number(timing.duration) || 0
    const iterations = Number(timing.iterations)
    return Number.isFinite(iterations) ? delay + duration * iterations + (Number(timing.endDelay) || 0) : null
  }
  const refreshAnimatingLayers = () => {
    animatingLayers = new Set()
    animatingTargets = new Set()
    for (const animation of animations) {
      if (!isMotionAnimation(animation)) continue
      const owner = ownerLayer(animation.effect?.target)
      if (!owner) continue
      const timing = animation.effect?.getTiming?.() || {}
      const computed = animation.effect?.getComputedTiming?.() || {}
      const current = Number(animation.currentTime)
      const delay = Number(timing.delay) || 0
      const duration = Number(timing.duration) || 0
      const iterations = Number(timing.iterations) || 1
      const active = computed.phase === "active" || (Number.isFinite(current) && current > delay && current < delay + duration * iterations)
      const progress = Number(computed.progress)
      if (active && (!Number.isFinite(progress) || (progress > .001 && progress < .999))) { animatingTargets.add(animation.effect?.target); if (animation.effect?.target === owner) animatingLayers.add(owner) }
    }
  }
  const pauseAt = async (time, phase) => {
    for (const animation of animations) { try { animation.pause(); animation.currentTime = time } catch {} }
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    refreshAnimatingLayers()
    return capture(phase, time)
  }
  const sampleTimes = new Set()
  const boundaryTimes = new Set()
  const randomTimes = new Set()
  const addSample = (time) => { const value = Math.round(Number(time)); if (Number.isFinite(value)) sampleTimes.add(Math.max(0, Math.min(Math.max(1, motionLength) - 1, value))) }
  const sampleOffsets = passes > 1 ? [0, (passes - 1) * authoredDuration] : [0]
  if (authoredDuration > 0) {
    for (const offset of sampleOffsets) {
      for (let time = 0; time < authoredDuration; time += motionSampleStep) addSample(offset + time)
      addSample(offset + authoredDuration - 1)
    }
  } else addSample(0)
  for (const animation of animations) {
    if (!isMotionAnimation(animation) || !isEntranceAnimation(animation)) continue
    const end = animationEndTime(animation)
    if (end == null || end < 0 || end > motionLength) continue
    boundaryTimes.add(Math.round(end))
    addSample(end)
  }
  let randomSeed = 0x9e3779b9
  const nextRandom = () => { randomSeed = (1664525 * randomSeed + 1013904223) >>> 0; return randomSeed / 0x100000000 }
  for (const offset of sampleOffsets) for (let index = 0; index < randomMotionSamples; index++) { const time = offset + Math.floor(nextRandom() * Math.max(1, authoredDuration - 1)); randomTimes.add(time); addSample(time) }
  const motionFrames = []
  for (const time of [...sampleTimes].sort((left, right) => left - right)) motionFrames.push(await pauseAt(time, "motion"))
  const settledFrame = await pauseAt(settledAt, "settled")
  const finalFrame = await pauseAt(motionLength + 10, "stop-frame")
  const frames = [baseline, settledFrame, finalFrame]
  const issues = []
  const issueIndex = new Map()
  const addIssue = (issue) => {
    const subtype = issue.fontSize != null ? "font" : issue.lineHeight != null ? "line" : issue.gap != null ? "gap" : (issue.sides || []).join(",")
    const key = [issue.type, issue.phase, issue.selector, issue.otherSelector || "", subtype].join("|")
    const existing = issueIndex.get(key)
    if (existing && issue.phase === "motion") {
      existing.firstSeenAtMs = Math.min(existing.firstSeenAtMs, issue.time)
      existing.lastSeenAtMs = Math.max(existing.lastSeenAtMs, issue.time)
      existing.sampleCount += 1
      if ((issue.overlap?.width || 0) * (issue.overlap?.height || 0) > (existing.overlap?.width || 0) * (existing.overlap?.height || 0)) existing.overlap = issue.overlap
      return
    }
    if (issue.phase === "motion") Object.assign(issue, { firstSeenAtMs: issue.time, lastSeenAtMs: issue.time, sampleCount: 1 })
    issueIndex.set(key, issue)
    issues.push(issue)
  }
  let transitionIgnoredPairs = 0
  const addFrameIssues = (frame) => {
    for (const issue of frameMarginIssues(frame)) addIssue(issue)
    const motionOnly = frame.phase === "motion"
    if (!motionOnly) {
      for (const layer of frame.textLayers) {
        if (layer.animating) continue
        if (layer.minFontSize != null && layer.minFontSize < minimumFontSize - 0.01) addIssue({ type: "text-too-small", phase: frame.phase, time: frame.time, selector: layer.selector, text: layer.text, fontSize: layer.minFontSize, minimum: minimumFontSize })
        if (layer.minLineHeight != null && layer.minLineHeight < minimumLineHeight - 0.01) addIssue({ type: "text-too-small", phase: frame.phase, time: frame.time, selector: layer.selector, text: layer.text, lineHeight: layer.minLineHeight, minimumLineHeight })
        const cropped = cropFor(layer)
        if (cropped) addIssue({ type: "text-cropped", phase: frame.phase, time: frame.time, selector: layer.selector, text: layer.text, sides: cropped.sides, box: layer.box, contentBox: layer.contentBox })
      }
    }
    const fragments = frame.textFragments
    for (let index = 0; index < fragments.length; index++) {
      const fragment = fragments[index]
      for (const other of fragments.slice(index + 1)) {
        if (fragment.layerSelector === other.layerSelector && !fragment.independent && !other.independent) continue
        const overlap = overlapFor(fragment, other)
        const gap = overlap ? null : textGapFor(fragment, other)
        const tooClose = gap != null && gap < minimumTextGap
        if (fragment.animating || other.animating) {
          if (overlap || tooClose) transitionIgnoredPairs++
          continue
        }
        if (overlap) addIssue({ type: "text-overlap", phase: frame.phase, time: frame.time, selector: fragment.selector, otherSelector: other.selector, layerSelector: fragment.layerSelector, otherLayerSelector: other.layerSelector, text: fragment.text, otherText: other.text, overlap })
        else if (tooClose) addIssue({ type: "text-too-close", phase: frame.phase, time: frame.time, selector: fragment.selector, otherSelector: other.selector, layerSelector: fragment.layerSelector, otherLayerSelector: other.layerSelector, text: fragment.text, otherText: other.text, gap, minimum: minimumTextGap })
      }
    }
  }
  addFrameIssues(baseline)
  for (const frame of motionFrames) addFrameIssues(frame)
  addFrameIssues(settledFrame)
  addFrameIssues(finalFrame)
  for (const required of requiredText) {
    const actual = finalFrame.textLayers.find((layer) => layer.selector === required.selector)
    if (!actual || !actual.text) addIssue({ type: "stop-frame-missing-text", phase: "stop-frame", time: finalFrame.time, selector: required.selector, text: required.text })
  }
  const publicFrame = (frame) => ({ ...frame, layers: frame.layers.map(publicLayer), textLayers: frame.textLayers.map(publicLayer), textFragments: frame.textFragments.map(publicLayer) })
  return { width: innerWidth, height: innerHeight, coordinateSpace: "ad-viewport-css-px", minimumTextGap, minimumTextFrameMargin, stopFrameTime: motionLength, motionSampleStepMs: motionSampleStep, sampledFrameCount: motionFrames.length, sampleTimes: [...sampleTimes].sort((left, right) => left - right), samplePlan: { strategy: "intervals + entrance-end boundaries + deterministic random paused states", boundaryTimes: [...boundaryTimes].sort((left, right) => left - right), randomTimes: [...randomTimes].sort((left, right) => left - right), randomCount: randomMotionSamples, transitionPolicy: "ignore text collision pairs while either layer has an active visual transition" }, transitionIgnoredPairs, preflightFragments: baseline.textFragments.map(publicLayer), frames: frames.map(publicFrame), layers: baseline.layers.map(({ el, rects, ...layer }) => layer), issues, pass: issues.length === 0 }
}

async function validateSize({ url, width, height, delayMs = 100, tolerance = 1, minFontSize = 10, minLineHeight = 8, motionSampleStepMs = MOTION_SAMPLE_STEP_MS, randomMotionSamples = RANDOM_MOTION_SAMPLE_COUNT, preflightOnly = false }) {
  const chrome = await findChrome()
  if (!chrome) throw new Error('no Chrome/Edge binary found; set OPEN_BANNER_CHROME to one')
  const profile = path.join(os.tmpdir(), 'open-banner-validate-' + process.pid + '-' + Date.now())
  await mkdir(profile, { recursive: true })
  const child = spawn(chrome, [
    '--headless=new', '--disable-gpu', '--hide-scrollbars', '--no-first-run',
    '--no-default-browser-check', '--disable-extensions', '--mute-audio',
    '--user-data-dir=' + profile, '--remote-debugging-port=0', 'about:blank',
  ], { cwd: repoRoot, stdio: 'ignore' })

  try {
    const port = await waitForDevToolsPort(profile)
    const target = await (await fetch('http://127.0.0.1:' + port + '/json/new?about:blank', { method: 'PUT' })).json()
    const client = await cdp(target.webSocketDebuggerUrl)
    await client.send('Page.enable')
    await client.send('Runtime.enable')
    await client.send('Emulation.setDeviceMetricsOverride', {
      width, height, deviceScaleFactor: 1, mobile: false, screenWidth: width, screenHeight: height,
    })
    await client.send('Page.navigate', { url })
    await client.once('Page.loadEventFired')
    await sleep(Math.max(0, delayMs))
    const randomCount = Math.max(0, Math.round(Number.isFinite(Number(randomMotionSamples)) ? Number(randomMotionSamples) : RANDOM_MOTION_SAMPLE_COUNT))
    const expression = 'window.__openBannerValidationTolerance = ' + (Number(tolerance) || 1)
      + ';window.__openBannerMinimumTextSize = ' + (Number(minFontSize) || 10)
      + ';window.__openBannerMinimumLineHeight = ' + (Number(minLineHeight) || 8)
      + ';window.__openBannerMotionSampleStep = ' + (Number(motionSampleStepMs) || MOTION_SAMPLE_STEP_MS)
      + ';window.__openBannerRandomMotionSamples = ' + randomCount
      + ';window.__openBannerMinimumTextGap = ' + MIN_TEXT_GAP_PX
      + ';window.__openBannerMinimumTextFrameMargin = ' + textFrameMarginForSize({ width, height })
      + ';window.__openBannerPreflightOnly = ' + (preflightOnly ? 'true' : 'false') + ';(' + validationExpression.toString() + ')()'
    const result = await client.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
    client.close()
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.text || 'validation script failed')
    return result.result?.value || { width, height, layers: [], issues: [{ type: 'validation-error', message: 'no result returned' }], pass: false }
  } finally {
    child.kill()
  }
}

function addPreflightReport(result, tolerance) {
  const viewport = { left: 0, top: 0, right: result.width, bottom: result.height }
  const frameMargin = textFrameMarginForSize({ width: result.width, height: result.height })
  const reports = [{ source: 'layout', time: null, fragments: result.preflightFragments || [] }]
  for (const frame of result.frames || []) {
    if (frame.phase === 'layout') continue
    const fragments = (frame.textFragments || []).filter((fragment) => !fragment.animating)
    if (fragments.length) reports.push({ source: frame.phase, time: frame.time, fragments })
  }
  const collisionMap = new Map()
  for (const report of reports) {
    for (const collision of analyzePreflightCollisions(report.fragments, { viewport, tolerance, gap: MIN_TEXT_GAP_PX, frameMargin })) {
      const pair = collision.otherLayerSelector
        ? [collision.layerSelector, collision.otherLayerSelector].sort().join('|')
        : collision.layerSelector
      const key = collision.type + '|' + pair
      const existing = collisionMap.get(key)
      if (existing) {
        existing.observedAtMs = existing.observedAtMs ?? collision.observedAtMs
        existing.observedAt = existing.observedAt || report.source
        existing.observedAtTimes = [...new Set([...(existing.observedAtTimes || []), report.time].filter((time) => time != null))]
      } else {
        collision.observedAt = report.source
        collision.observedAtMs = report.time
        collision.observedAtTimes = report.time == null ? [] : [report.time]
        collisionMap.set(key, collision)
      }
    }
  }
  const preflightCollisions = [...collisionMap.values()]
  result.preflight = {
    fragmentCount: (result.preflightFragments || []).length,
    collisionCount: preflightCollisions.length,
    autoFixableCount: preflightCollisions.filter((collision) => collision.resolution === 'auto-relocate').length,
    layoutRequiredCount: preflightCollisions.filter((collision) => collision.resolution === 'layout-required').length,
    collisions: preflightCollisions,
  }
  if (preflightCollisions.length) {
    const unmatched = []
    for (const collision of preflightCollisions) {
      const issueType = collision.type === 'preflight-overlap'
        ? 'text-overlap'
        : collision.type === 'preflight-text-gap' ? 'text-too-close' : 'text-frame-margin'
      const matchingIssue = (result.issues || []).find((issue) => {
        if (issue.type !== issueType) return false
        if (issueType === 'text-frame-margin') return issue.layerSelector === collision.layerSelector
        const pair = new Set([collision.layerSelector, collision.otherLayerSelector])
        return new Set([issue.layerSelector, issue.otherLayerSelector]).size === 2
          && [...pair].every((selector) => [issue.layerSelector, issue.otherLayerSelector].includes(selector))
      })
      if (matchingIssue) matchingIssue.preflight = { resolution: collision.resolution, suggestions: collision.suggestions, observedAt: collision.observedAt, observedAtMs: collision.observedAtMs, timeWindow: collision.timeWindow }
      else unmatched.push(collision)
    }
    result.issues = [...(result.issues || []), ...unmatched]
    result.pass = false
  }
  return result
}

/**
 * Render every declared size and check visible text layers at regular paused
 * states, entrance boundaries, and deterministic random points. Active visual
 * transitions are diagnostic-only for collision purposes; stable overlaps are
 * hard failures. The result also carries the bbox/timing preflight used by the
 * UI and MCP to propose a relocation before asking for a new layout.
 */
export async function validateAd(dir, {
  delayMs = 100,
  tolerance = 1,
  minFontSize = 10,
  minLineHeight = 8,
  motionSampleStepMs = MOTION_SAMPLE_STEP_MS,
  randomMotionSamples = RANDOM_MOTION_SAMPLE_COUNT,
  baseUrl = 'http://localhost:' + (Number(process.env.OPEN_BANNER_PORT) || 8791),
} = {}) {
  const files = await adSizeFiles(dir)
  if (!files.length) throw new Error('no ad size HTML files found')
  const checked = []
  for (const file of files) {
    try {
      const result = await validateSize({
        url: (baseUrl.endsWith('/') ? baseUrl.slice(0, -1) : baseUrl) + file.path,
        width: file.width,
        height: file.height,
        delayMs,
        tolerance,
        minFontSize,
        minLineHeight,
        motionSampleStepMs,
        randomMotionSamples,
      })
      addPreflightReport(result, tolerance)
      checked.push({ ...file, ...result })
    } catch (err) {
      checked.push({ ...file, layers: [], issues: [{ type: 'render-error', message: String(err.message || err) }], pass: false })
    }
  }
  const issues = checked.flatMap((result) => result.issues.map((issue) => ({ ...issue, path: result.path, width: result.width, height: result.height })))
  const preflightTypes = ['preflight-overlap', 'preflight-text-gap', 'preflight-frame-margin']
  return {
    directory: toRepoPath(dir),
    pass: checked.every((result) => result.pass),
    checked,
    summary: {
      sizeCount: checked.length,
      layerCount: checked.reduce((sum, result) => sum + result.layers.length, 0),
      sampledFrameCount: checked.reduce((sum, result) => sum + (result.sampledFrameCount || 0), 0),
      sampledBoundaryCount: checked.reduce((sum, result) => sum + (result.samplePlan?.boundaryTimes?.length || 0), 0),
      sampledRandomCount: checked.reduce((sum, result) => sum + (result.samplePlan?.randomTimes?.length || 0), 0),
      transitionIgnoredPairCount: checked.reduce((sum, result) => sum + (result.transitionIgnoredPairs || 0), 0),
      overlapCount: issues.filter((issue) => issue.type === 'text-overlap').length,
      motionOverlapCount: issues.filter((issue) => issue.type === 'text-overlap' && issue.phase === 'motion').length,
      preflightCollisionCount: issues.filter((issue) => preflightTypes.includes(issue.type)).length,
      autoFixableCollisionCount: issues.filter((issue) => preflightTypes.includes(issue.type) && issue.resolution === 'auto-relocate').length,
      layoutRequiredCollisionCount: issues.filter((issue) => preflightTypes.includes(issue.type) && issue.resolution === 'layout-required').length,
      croppedCount: issues.filter((issue) => issue.type === 'text-cropped').length,
      tooSmallCount: issues.filter((issue) => issue.type === 'text-too-small').length,
      tooCloseCount: issues.filter((issue) => issue.type === 'text-too-close').length,
      textFrameMarginCount: issues.filter((issue) => issue.type === 'text-frame-margin').length,
      missingStopTextCount: issues.filter((issue) => issue.type === 'stop-frame-missing-text').length,
      errorCount: issues.filter((issue) => !['text-overlap', ...preflightTypes, 'text-too-close', 'text-frame-margin', 'text-cropped', 'text-too-small', 'stop-frame-missing-text'].includes(issue.type)).length,
    },
    issues,
  }
}

/**
 * Run only the layout/timing preflight. This is intentionally separate from
 * validateAd: an agent can inspect stable bboxes and receive relocation or
 * new-layout recommendations before spending time on screenshots.
 */
export async function preflightAd(dir, {
  delayMs = 100,
  tolerance = 1,
  baseUrl = 'http://localhost:' + (Number(process.env.OPEN_BANNER_PORT) || 8791),
} = {}) {
  const files = await adSizeFiles(dir)
  if (!files.length) throw new Error('no ad size HTML files found')
  const checked = []
  for (const file of files) {
    try {
      const result = await validateSize({
        url: (baseUrl.endsWith('/') ? baseUrl.slice(0, -1) : baseUrl) + file.path,
        width: file.width,
        height: file.height,
        delayMs,
        tolerance,
        preflightOnly: true,
      })
      checked.push({ ...file, ...addPreflightReport(result, tolerance) })
    } catch (err) {
      checked.push({ ...file, layers: [], issues: [{ type: 'render-error', message: String(err.message || err) }], pass: false })
    }
  }
  const issues = checked.flatMap((result) => result.issues.map((issue) => ({ ...issue, path: result.path, width: result.width, height: result.height })))
  return {
    directory: toRepoPath(dir),
    pass: checked.every((result) => result.pass),
    checked,
    summary: {
      sizeCount: checked.length,
      fragmentCount: checked.reduce((sum, result) => sum + (result.preflight?.fragmentCount || 0), 0),
      preflightCollisionCount: issues.filter((issue) => ['preflight-overlap', 'preflight-text-gap', 'preflight-frame-margin'].includes(issue.type)).length,
      autoFixableCollisionCount: issues.filter((issue) => ['preflight-overlap', 'preflight-text-gap', 'preflight-frame-margin'].includes(issue.type) && issue.resolution === 'auto-relocate').length,
      layoutRequiredCollisionCount: issues.filter((issue) => ['preflight-overlap', 'preflight-text-gap', 'preflight-frame-margin'].includes(issue.type) && issue.resolution === 'layout-required').length,
      tooCloseCount: issues.filter((issue) => issue.type === 'text-too-close').length,
      textFrameMarginCount: issues.filter((issue) => issue.type === 'text-frame-margin').length,
      errorCount: issues.filter((issue) => issue.type === 'render-error').length,
    },
    issues,
  }
}

export async function saveFile(relPath, content, encoding = 'utf8') {
  const full = resolveSafe(relPath)
  await mkdir(path.dirname(full), { recursive: true })
  if (encoding === 'base64') await writeFile(full, Buffer.from(content, 'base64'))
  else await writeFile(full, content, 'utf8')
  return toRepoPath(full)
}

export async function listAds() {
  const adsDir = path.join(repoRoot, 'ads')
  let dirs = []
  try { dirs = await readdir(adsDir, { withFileTypes: true }) } catch { return [] }
  const out = []
  for (const d of dirs) {
    if (!d.isDirectory() || d.name.startsWith('.')) continue
    const full = path.join(adsDir, d.name)
    const files = await walk(full)
    out.push({
      dir: toRepoPath(full),
      sizes: files.filter((f) => /\.html?$/i.test(f.name)).map((f) => f.name),
      bytes: (await Promise.all(files.map(async (f) => (await stat(f.full)).size))).reduce((a, b) => a + b, 0),
    })
  }
  return out
}

// --- starter templates ------------------------------------------------------

export const templatesDir = path.join(here, 'templates')

export async function listTemplates() {
  let dirs = []
  try { dirs = await readdir(templatesDir, { withFileTypes: true }) } catch { return [] }
  const out = []
  for (const d of dirs) {
    if (!d.isDirectory() || d.name.startsWith('.')) continue
    const full = path.join(templatesDir, d.name)
    let meta = {}
    try { meta = JSON.parse(await readFile(path.join(full, 'meta.json'), 'utf8')) } catch {}
    const files = await walk(full)
    out.push({
      name: d.name,
      label: meta.label || d.name,
      description: meta.description || '',
      preview: toRepoPath(path.join(full, meta.preview || '300x250.html')),
      sizes: files.filter((f) => /\.html?$/i.test(f.name)).map((f) => f.name.replace(/\.html?$/i, '')),
      bytes: (await Promise.all(files.map(async (f) => (await stat(f.full)).size))).reduce((a, b) => a + b, 0),
    })
  }
  out.sort((a, b) => a.label.localeCompare(b.label))
  return out
}

/** Copy a starter template into ads/<name>/ and return its first size file. */
export async function createAdFromTemplate(template, adName) {
  const safeName = String(adName || '').trim().toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '')
  if (!safeName) throw new Error('an ad name is required')
  if (!/^[a-z0-9-]+$/.test(String(template))) throw new Error('bad template name')
  const src = path.join(templatesDir, template)
  try { await stat(src) } catch { throw new Error(`no such template: ${template}`) }

  const destDir = resolveSafe(`/ads/${safeName}`)
  try {
    await stat(destDir)
    throw new Error(`/ads/${safeName} already exists — pick another name`)
  } catch (err) {
    if (!String(err.message).includes('already exists')) { /* ENOENT: good */ } else throw err
  }

  const files = await walk(src)
  for (const f of files) {
    if (f.name === 'meta.json') continue // editor-only metadata, not part of a creative
    const target = path.join(destDir, f.name)
    await mkdir(path.dirname(target), { recursive: true })
    let content = await readFile(f.full)
    if (/\.html?$/i.test(f.name)) {
      const html = content.toString('utf8')
      const state = readStateFromHtml(html) || emptyState()
      content = Buffer.from(applyStateToHtml(html, state, f.name.replace(/\.html?$/i, '')))
    }
    await writeFile(target, content)
  }
  const entry = files.map((f) => f.name).filter((n) => /\.html?$/i.test(n)).sort()[0]
  return { dir: toRepoPath(destDir), entry: toRepoPath(path.join(destDir, entry)) }
}

export const ASSET_EXT = /\.(png|jpe?g|webp|gif|svg|avif|mp4|webm|txt|csv|json)$/i

export async function listAssets(dir) {
  const files = await walk(dir)
  const out = []
  for (const f of files) {
    if (!ASSET_EXT.test(f.name)) continue
    out.push({ path: f.name, url: toRepoPath(f.full), bytes: (await stat(f.full)).size })
  }
  out.sort((a, b) => a.path.localeCompare(b.path))
  return out
}
