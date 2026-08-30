// Shared, dependency-free helpers used by both the HTTP bridge (server.mjs)
// and the MCP server (mcp-server.mjs): safe path resolution, the shippable-file
// scanner, the budget calculator, the store-only ZIP writer, headless-Chrome
// screenshots, and the imagegen bridge.

import { readFile, writeFile, mkdir, readdir, stat } from 'node:fs/promises'
import { spawn } from 'node:child_process'
import path from 'node:path'
import os from 'node:os'
import { fileURLToPath } from 'node:url'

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

const validationExpression = [
  "(async () => {",
  "  if (document.fonts?.ready) await document.fonts.ready",
  "  const settleStyle = document.createElement(\"style\")",
  "  settleStyle.textContent = \"*, *::before, *::after { animation: none !important; transition: none !important; }\"",
  "  document.head.appendChild(settleStyle)",
  "  await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))",
  "",
  "  const scene = document.querySelector(\".scene\") || document.body",
  "  const viewport = { left: 0, top: 0, right: innerWidth, bottom: innerHeight }",
  "  const tolerance = Number(window.__openBannerValidationTolerance || 1)",
  "",
  "  const visible = (el) => {",
  "    let node = el",
  "    while (node && node !== document.documentElement) {",
  "      const style = getComputedStyle(node)",
  "      if (style.display === \"none\" || style.visibility === \"hidden\" || Number.parseFloat(style.opacity || \"1\") < 0.01) return false",
  "      node = node.parentElement",
  "    }",
  "    const rect = el.getBoundingClientRect()",
  "    return rect.width > 0.5 && rect.height > 0.5",
  "  }",
  "",
  "  const textRects = (el) => {",
  "    const rects = []",
  "    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)",
  "    let node = walker.nextNode()",
  "    while (node) {",
  "      if (node.nodeValue.trim() && visible(node.parentElement)) {",
  "        const range = document.createRange()",
  "        range.selectNodeContents(node)",
  "        for (const rect of range.getClientRects()) {",
  "          if (rect.width > 0.5 && rect.height > 0.5) rects.push({ left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom, width: rect.width, height: rect.height })",
  "        }",
  "        range.detach()",
  "      }",
  "      node = walker.nextNode()",
  "    }",
  "    return rects",
  "  }",
  "",
  "  const selectorFor = (el) => {",
  "    const index = [...scene.children].indexOf(el) + 1",
  "    const classes = [...el.classList].filter(Boolean).map((name) => \".\" + name).join(\"\")",
  "    return \".scene > \" + el.tagName.toLowerCase() + classes + \":nth-child(\" + index + \")\"",
  "  }",
  "",
  "  const clipRectsFor = (el) => {",
  "    const clips = [viewport]",
  "    let node = el.parentElement",
  "    while (node) {",
  "      const style = getComputedStyle(node)",
  "      if ([\"hidden\", \"clip\", \"scroll\", \"auto\"].includes(style.overflowX) || [\"hidden\", \"clip\", \"scroll\", \"auto\"].includes(style.overflowY)) {",
  "        const rect = node.getBoundingClientRect()",
  "        clips.push({ left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom })",
  "      }",
  "      node = node.parentElement",
  "    }",
  "    return clips",
  "  }",
  "",
  "  const cropFor = (layer) => {",
  "    for (const rect of layer.rects) {",
  "      for (const clip of clipRectsFor(layer.el)) {",
  "        const sides = []",
  "        if (rect.left < clip.left - tolerance) sides.push(\"left\")",
  "        if (rect.top < clip.top - tolerance) sides.push(\"top\")",
  "        if (rect.right > clip.right + tolerance) sides.push(\"right\")",
  "        if (rect.bottom > clip.bottom + tolerance) sides.push(\"bottom\")",
  "        if (sides.length) return { sides, rect, clip }",
  "      }",
  "    }",
  "    const style = getComputedStyle(layer.el)",
  "    const clippedOverflow = [\"hidden\", \"clip\", \"scroll\", \"auto\"].includes(style.overflowX) || [\"hidden\", \"clip\", \"scroll\", \"auto\"].includes(style.overflowY)",
  "    if (clippedOverflow && (layer.el.scrollWidth > layer.el.clientWidth + tolerance || layer.el.scrollHeight > layer.el.clientHeight + tolerance)) {",
  "      return { sides: [ ...(layer.el.scrollWidth > layer.el.clientWidth + tolerance ? [\"right\"] : []), ...(layer.el.scrollHeight > layer.el.clientHeight + tolerance ? [\"bottom\"] : []) ], rect: layer.el.getBoundingClientRect(), clip: layer.el.getBoundingClientRect() }",
  "    }",
  "    return null",
  "  }",
  "",
  "  const overlapFor = (left, right) => {",
  "    for (const a of left.rects) for (const b of right.rects) {",
  "      const box = { left: Math.max(a.left, b.left), top: Math.max(a.top, b.top), right: Math.min(a.right, b.right), bottom: Math.min(a.bottom, b.bottom) }",
  "      box.width = box.right - box.left",
  "      box.height = box.bottom - box.top",
  "      if (box.width > tolerance && box.height > tolerance) return box",
  "    }",
  "    return null",
  "  }",
  "",
  "  const round = (value) => Math.round(value * 100) / 100",
  "  const rectData = (rect) => rect ? { x: round(rect.left), y: round(rect.top), w: round(Number.isFinite(rect.width) ? rect.width : rect.right - rect.left), h: round(Number.isFinite(rect.height) ? rect.height : rect.bottom - rect.top), right: round(rect.right), bottom: round(rect.bottom) } : null",
  "  const unionRect = (rects) => rects.length ? rects.reduce((out, rect) => ({ left: Math.min(out.left, rect.left), top: Math.min(out.top, rect.top), right: Math.max(out.right, rect.right), bottom: Math.max(out.bottom, rect.bottom) }), { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity }) : null",
  "  const visibleText = (root) => {",
  "    const collect = (node) => {",
  "      if (node.nodeType === Node.TEXT_NODE) return node.nodeValue || \"\"",
  "      if (node.nodeType !== Node.ELEMENT_NODE) return \"\"",
  "      if (node.tagName === \"BR\") return \"\\n\"",
  "      if (node !== root && !visible(node)) return \"\"",
  "      return [...node.childNodes].map(collect).join(\"\")",
  "    }",
  "    return collect(root)",
  "  }",
  "  const layers = [...scene.children].map((el) => {",
  "    const isVisible = visible(el)",
  "    const rects = isVisible ? textRects(el) : []",
  "    const contentRect = unionRect(rects)",
  "    const tag = el.tagName.toLowerCase()",
  "    const style = getComputedStyle(el)",
  "    const zIndex = style.zIndex === \"auto\" ? null : Number(style.zIndex)",
  "    const layerText = isVisible ? visibleText(el) : (el.textContent || \"\")",
  "    const box = rectData(el.getBoundingClientRect())",
  "    return { el, rects, selector: selectorFor(el), tag, type: rects.length ? \"text\" : tag === \"img\" ? \"image\" : tag === \"video\" ? \"video\" : \"layer\", visible: isVisible, zIndex: Number.isFinite(zIndex) ? zIndex : null, text: layerText.replace(/\\s+/g, \" \").trim().slice(0, 140), x: box.x, y: box.y, w: box.w, h: box.h, box, contentBox: rectData(contentRect) }",
  "  })",
  "  const textLayers = layers.filter((layer) => layer.visible && layer.rects.length)",
  "",
  "  const issues = []",
  "  for (let i = 0; i < textLayers.length; i++) {",
  "    const cropped = cropFor(textLayers[i])",
  "    if (cropped) issues.push({ type: \"text-cropped\", selector: textLayers[i].selector, text: textLayers[i].text, sides: cropped.sides, box: textLayers[i].box, contentBox: textLayers[i].contentBox })",
  "    for (let j = i + 1; j < textLayers.length; j++) {",
  "      const overlap = overlapFor(textLayers[i], textLayers[j])",
  "      if (overlap) issues.push({ type: \"text-overlap\", selector: textLayers[i].selector, otherSelector: textLayers[j].selector, text: textLayers[i].text, otherText: textLayers[j].text, overlap })",
  "    }",
  "  }",
  "",
  "  return { width: innerWidth, height: innerHeight, coordinateSpace: \"ad-viewport-css-px\", viewport: { x: 0, y: 0, w: innerWidth, h: innerHeight }, layers: layers.map(({ el, rects, ...layer }) => layer), issues, pass: issues.length === 0 }",
  "})()",
].join("\n")

async function validateSize({ url, width, height, delayMs = 100, tolerance = 1 }) {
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
    const expression = 'window.__openBannerValidationTolerance = ' + (Number(tolerance) || 1) + ';' + validationExpression
    const result = await client.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
    client.close()
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.text || 'validation script failed')
    return result.result?.value || { width, height, layers: [], issues: [{ type: 'validation-error', message: 'no result returned' }], pass: false }
  } finally {
    child.kill()
  }
}

/**
 * Render every declared size in a creative and check visible text layers for
 * pairwise overlap and for glyphs clipped by the ad viewport or an overflow
 * ancestor. The result is intentionally structured for both the UI and MCP.
 */
export async function validateAd(dir, {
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
      })
      checked.push({ ...file, ...result })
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
      layerCount: checked.reduce((sum, result) => sum + result.layers.length, 0),
      overlapCount: issues.filter((issue) => issue.type === 'text-overlap').length,
      croppedCount: issues.filter((issue) => issue.type === 'text-cropped').length,
      errorCount: issues.filter((issue) => !['text-overlap', 'text-cropped'].includes(issue.type)).length,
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
    await writeFile(target, await readFile(f.full))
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
