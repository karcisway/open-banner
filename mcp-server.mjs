#!/usr/bin/env node
// open-banner MCP server (stdio, JSON-RPC 2.0, zero dependencies).
//
// Lets an outside model — ChatGPT via a custom MCP connector, Claude Code, any
// MCP client — drive the same creatives the browser editor drives: list ads,
// read them, generate art, patch position/animation state, take a real headless
// screenshot to look at what it just did, weigh the bundle against the Google
// Ads 150 KB cap, and export the ZIP. Every write pings the running bridge
// server so an open editor tab live-reloads. Export is gated by the same
// browser-measured quality check used by the editor.
//
// Register it (Claude Code):
//   claude mcp add open-banner -- node <repo>/mcp-server.mjs
// or in any MCP client config:
//   { "command": "node", "args": ["<repo>/mcp-server.mjs"] }

import { readFile } from 'node:fs/promises'
import path from 'node:path'
import {
  repoRoot, resolveSafe, toRepoPath, saveFile, budgetReport, buildAdZip,
  generateImage, screenshot, listAds, listAssets, listTemplates, createAdFromTemplate, DEFAULT_BUDGET,
  validateAd, preflightAd,
} from './lib.mjs'
import { presetsFor, ANIMS } from './src/lib/animations.mjs'
import { readStateFromHtml, applyStateToHtml, mergeState, emptyState } from './src/lib/emit.mjs'

const BRIDGE_PORT = Number(process.env.OPEN_BANNER_PORT) || 8791
const PROTOCOL_VERSION = '2024-11-05'

async function notifyEditor(event) {
  try {
    await fetch(`http://localhost:${BRIDGE_PORT}/api/notify`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(event),
    })
  } catch {} // bridge server not running — editing files directly is still fine
}

// --- tools ------------------------------------------------------------------

const tools = {
  list_ads: {
    description: 'List the creatives in ads/, with their size variants and current total bytes on disk.',
    inputSchema: { type: 'object', properties: {} },
    async run() {
      return json(await listAds())
    },
  },

  list_templates: {
    description: 'Starter templates a new creative can be built from: name, what it is for, and the sizes it ships.',
    inputSchema: { type: 'object', properties: {} },
    async run() {
      return json(await listTemplates())
    },
  },

  new_ad_from_template: {
    description: 'Copy a starter template into ads/<name>/ and return the entry HTML file to edit. Fails if that folder already exists.',
    inputSchema: {
      type: 'object',
      properties: {
        template: { type: 'string', description: 'a name from list_templates' },
        name: { type: 'string', description: 'folder name for the new creative' },
      },
      required: ['template', 'name'],
    },
    async run({ template, name }) {
      const created = await createAdFromTemplate(template, name)
      await notifyEditor({ type: 'ad-created', ...created })
      return json(created)
    },
  },

  read_ad: {
    description: 'Read one ad HTML file plus its saved open-banner editor state (positions, animations, text/image overrides).',
    inputSchema: {
      type: 'object',
      properties: { path: { type: 'string', description: 'repo-relative, e.g. /ads/app-italia-editorial/300x250.html' } },
      required: ['path'],
    },
    async run({ path: p }) {
      const html = await readFile(resolveSafe(p), 'utf8')
      return json({ path: p, state: readStateFromHtml(html) || emptyState(), html })
    },
  },

  write_file: {
    description: 'Write a text file anywhere inside the repo (HTML, CSS, JS). Use patch_ad instead for position/animation edits.',
    inputSchema: {
      type: 'object',
      properties: { path: { type: 'string' }, content: { type: 'string' } },
      required: ['path', 'content'],
    },
    async run({ path: p, content }) {
      const written = await saveFile(p, content)
      await notifyEditor({ type: 'file', path: written })
      return text(`wrote ${written} (${Buffer.byteLength(content, 'utf8')} bytes)`)
    },
  },

  list_animations: {
    description: 'The animation library: every In, Out and ambient-loop preset name, its label, and the knobs it accepts.',
    inputSchema: { type: 'object', properties: {} },
    async run() {
      return json({ in: presetsFor('in'), out: presetsFor('out'), amb: presetsFor('amb') })
    },
  },

  patch_ad: {
    description:
      'Merge a partial editor state into an ad and re-emit its CSS. Patch shape: '
      + '{ timeline?: {duration}, quality?: {stopFrame?: "final"}, overrides?: { default|breakpoint1|breakpoint2: { "<css selector>": '
      + '{ left?, top?, width?, height? (percent), display?, rotate? (degrees), zIndex?, in?: {preset, delay, duration, ease?, opts?}, '
      + 'out?: {preset, delay, duration, ease?, opts?}, amb?: {preset, delay, duration, ease?, opts?} (an ambient loop such as slow-zoom, running while the layer is on screen and stopping at 30s) } } }, text?: {selector: html}, images?: {selector: src} }. '
      + 'To reveal a headline word by word, put `<span class="ob-part">` around each word with write_file, then give each one its own `in` with stepped delays. For a narrow strip, use two block `.ob-part` spans, mark the final one with `data-ob-stop-frame="true"`, give the first an `endMs` and the second a `startMs`, and leave the final one without an exit. '
      + 'Only keyframes for the presets used are written into the file.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string' },
        patch: { type: 'object' },
        applyToSiblings: { type: 'boolean', description: 'also write the same state into the other size files in that folder' },
      },
      required: ['path', 'patch'],
    },
    async run({ path: p, patch, applyToSiblings }) {
      const full = resolveSafe(p)
      const html = await readFile(full, 'utf8')
      const state = mergeState(readStateFromHtml(html) || emptyState(), patch || {})
      const written = [await saveFile(p, applyStateToHtml(html, state))]

      if (applyToSiblings) {
        const dir = path.dirname(full)
        const { readdir } = await import('node:fs/promises')
        for (const name of await readdir(dir)) {
          if (!/\.html?$/i.test(name) || path.join(dir, name) === full) continue
          const sibRel = toRepoPath(path.join(dir, name))
          const sibHtml = await readFile(path.join(dir, name), 'utf8')
          written.push(await saveFile(sibRel, applyStateToHtml(sibHtml, state)))
        }
      }
      await notifyEditor({ type: 'file', path: written[0] })
      return json({ written, state })
    },
  },

  generate_image: {
    description: 'Generate art with gpt-image-2 through the local ChatGPT-OAuth proxy (image-gen skill) and write it into the repo.',
    inputSchema: {
      type: 'object',
      properties: {
        prompt: { type: 'string' },
        out: { type: 'string', description: 'repo-relative output path, e.g. /ads/my-ad/assets/hero.png' },
        size: { type: 'string', enum: ['1024x1024', '1536x1024', '1024x1536', 'auto'] },
        quality: { type: 'string', enum: ['low', 'medium', 'high'] },
        background: { type: 'string', enum: ['auto', 'opaque', 'transparent'] },
      },
      required: ['prompt', 'out'],
    },
    async run(args) {
      const p = await generateImage(args)
      await notifyEditor({ type: 'asset', path: p })
      return text(`generated ${p}`)
    },
  },

  screenshot_ad: {
    description: 'Render an ad at its declared size (or an explicitly supplied size) in headless Chrome and return the PNG, so you can look at your own edit and iterate.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string' },
        width: { type: 'number' }, height: { type: 'number' },
        delayMs: { type: 'number', description: 'virtual time to let the entrance animations play before the shot (default 1500)' },
      },
      required: ['path'],
    },
    async run({ path: p, width, height, delayMs = 1500 }) {
      let renderWidth = Number(width)
      let renderHeight = Number(height)
      if (!Number.isFinite(renderWidth) || !Number.isFinite(renderHeight)) {
        const source = await readFile(resolveSafe(p), 'utf8')
        const match = source.match(/<meta[^>]+name=["']ad\.size["'][^>]+content=["']width=(\d+),height=(\d+)["']/i)
        if (match) {
          renderWidth = Number(match[1])
          renderHeight = Number(match[2])
        }
      }
      if (!Number.isFinite(renderWidth) || !Number.isFinite(renderHeight)) {
        renderWidth = 300
        renderHeight = 250
      }
      const out = `/.shots/${path.basename(p, path.extname(p))}-${renderWidth}x${renderHeight}.png`
      const saved = await screenshot({
        url: `http://localhost:${BRIDGE_PORT}${p}`,
        out, width: renderWidth, height: renderHeight, delayMs,
      })
      const data = await readFile(resolveSafe(saved))
      return {
        content: [
          { type: 'text', text: `${saved} — ${renderWidth}x${renderHeight}, ${data.length} bytes` },
          { type: 'image', data: data.toString('base64'), mimeType: 'image/png' },
        ],
      }
    },
  },

  validate_ad: {
    description: 'Render every declared size and run the mandatory quality gate. It samples paused interval points, the end of every finite entrance animation, and deterministic random points; text collision pairs are ignored while either layer is in a visual transition. It also enforces a minimum 4px gap between independent text layers and a size-aware 5px+ frame margin, then runs the stable bbox/timing preflight with safe-frame relocation proposals or a layout-required recommendation.',
    inputSchema: {
      type: 'object',
      properties: {
        dir: { type: 'string', description: 'repo-relative creative directory, e.g. /ads/my-ad' },
        delayMs: { type: 'number', description: 'settling delay before measuring layout (default 100)' },
        tolerance: { type: 'number', description: 'pixel tolerance before a collision/crop is reported (default 1)' },
        minFontSize: { type: 'number', description: 'minimum computed text font size in CSS pixels (default 10)' },
        minLineHeight: { type: 'number', description: 'minimum measured text line box height in CSS pixels (default 8)' },
        motionSampleStepMs: { type: 'number', description: 'milliseconds between animation collision samples (default 250, minimum 50)' },
        randomMotionSamples: { type: 'number', description: 'deterministic paused random samples per motion pass (default 5)' },
      },
      required: ['dir'],
    },
    async run({ dir, delayMs = 100, tolerance = 1, minFontSize = 10, minLineHeight = 8, motionSampleStepMs = 250, randomMotionSamples = 5 }) {
      return json(await validateAd(resolveSafe(dir), {
        delayMs,
        tolerance,
        minFontSize,
        minLineHeight,
        motionSampleStepMs,
        randomMotionSamples,
        baseUrl: 'http://localhost:' + BRIDGE_PORT,
      }))
    },
  },

  preflight_ad: {
    description: 'Run the layout/timing preflight without screenshots or motion sampling. It measures text bboxes at each declared size, checks the size-aware safe frame and 4px inter-layer gap, intersects only stable timing windows, and returns a deterministic auto-relocation proposal when possible; otherwise it marks the item layout-required for the agent to redesign.',
    inputSchema: {
      type: 'object',
      properties: {
        dir: { type: 'string', description: 'repo-relative creative directory, e.g. /ads/my-ad' },
        delayMs: { type: 'number', description: 'settling delay before measuring layout (default 100)' },
        tolerance: { type: 'number', description: 'pixel tolerance before a collision is reported (default 1)' },
      },
      required: ['dir'],
    },
    async run({ dir, delayMs = 100, tolerance = 1 }) {
      return json(await preflightAd(resolveSafe(dir), {
        delayMs,
        tolerance,
        baseUrl: 'http://localhost:' + BRIDGE_PORT,
      }))
    },
  },

  list_assets: {
    description: 'List the image/video assets in a creative directory with their byte sizes.',
    inputSchema: { type: 'object', properties: { dir: { type: 'string' } }, required: ['dir'] },
    async run({ dir }) {
      return json(await listAssets(resolveSafe(dir)))
    },
  },

  check_budget: {
    description:
      'Weigh what an export would actually ship (referenced files only, editor state stripped) against a byte limit — '
      + `default ${DEFAULT_BUDGET} (the Google Ads HTML5 cap). Lists the heaviest files and what was excluded as unused.`,
    inputSchema: {
      type: 'object',
      properties: { dir: { type: 'string' }, limit: { type: 'number' }, all: { type: 'boolean', description: 'count every file, not just referenced ones' } },
      required: ['dir'],
    },
    async run({ dir, limit, all }) {
      return json(await budgetReport(resolveSafe(dir), { limit: limit || DEFAULT_BUDGET, usedOnly: !all }))
    },
  },

  export_zip: {
    description: 'Run the mandatory quality check for every declared size, including stable bbox/timing preflight and paused motion samples, then build the upload-ready ZIP (referenced files only). Fails if text is too small, stable text overlaps/crops, the final stop frame is missing text, or the bundle is over the limit.',
    inputSchema: {
      type: 'object',
      properties: {
        dir: { type: 'string' },
        out: { type: 'string', description: 'defaults to <dir>.zip beside the creative folder' },
        limit: { type: 'number' },
        force: { type: 'boolean', description: 'export even when over the limit' },
      },
      required: ['dir'],
    },
    async run({ dir, out, limit = DEFAULT_BUDGET, force }) {
      const full = resolveSafe(dir)
      const quality = await validateAd(full, { baseUrl: 'http://localhost:' + BRIDGE_PORT })
      if (!quality.pass) {
        return json({ ok: false, reason: 'quality check failed', quality }, true)
      }
      const report = await budgetReport(full, { limit })
      if (!report.pass && !force) {
        return json({ ok: false, reason: 'over budget', ...report }, true)
      }
      const { zip, entries } = await buildAdZip(full)
      const target = out || toRepoPath(full) + '.zip'
      await saveFile(target, zip.toString('base64'), 'base64')
      return json({ ok: true, zip: target, bytes: zip.length, files: entries.map((e) => e.name), budget: report })
    },
  },
}

function text(t) { return { content: [{ type: 'text', text: t }] } }
function json(obj, isError = false) {
  return { content: [{ type: 'text', text: JSON.stringify(obj, null, 2) }], isError }
}

// --- JSON-RPC over stdio ----------------------------------------------------

function write(msg) {
  process.stdout.write(JSON.stringify(msg) + '\n')
}

async function handle(msg) {
  const { id, method, params } = msg
  if (method === 'initialize') {
    return {
      protocolVersion: PROTOCOL_VERSION,
      capabilities: { tools: {} },
      serverInfo: { name: 'open-banner', version: '2.0.0' },
      instructions:
        `Banner editor for HTML5 display ads rooted at ${repoRoot}. Typical loop: list_templates / list_ads -> `
        + 'new_ad_from_template or read_ad -> '
        + 'generate_image / patch_ad -> preflight_ad to inspect bbox/timing collisions -> screenshot_ad to see the result -> iterate -> validate_ad -> check_budget -> export_zip. Export is quality-gated. '
        + `Every creative must fit ${DEFAULT_BUDGET} bytes. Animation presets come from list_animations. `
        + `screenshot_ad needs the bridge server running: node server.mjs`,
    }
  }
  if (method === 'ping') return {}
  if (method === 'tools/list') {
    return {
      tools: Object.entries(tools).map(([name, t]) => ({
        name, description: t.description, inputSchema: t.inputSchema,
      })),
    }
  }
  if (method === 'tools/call') {
    const tool = tools[params?.name]
    if (!tool) throw new Error(`unknown tool: ${params?.name}`)
    return await tool.run(params.arguments || {})
  }
  if (method?.startsWith('notifications/')) return null
  throw new Error(`unknown method: ${method}`)
}

let buffer = ''
let inFlight = 0
let draining = false
let stdinEnded = false

function settle() {
  // only leave once stdin is closed, nothing is still queued in the buffer, and
  // no tool call is still running
  if (stdinEnded && !draining && inFlight === 0) process.exit(0)
}

process.stdin.setEncoding('utf8')
process.stdin.on('data', async (chunk) => {
  buffer += chunk
  draining = true
  let idx
  while ((idx = buffer.indexOf('\n')) !== -1) {
    const line = buffer.slice(0, idx).trim()
    buffer = buffer.slice(idx + 1)
    if (!line) continue
    let msg
    try { msg = JSON.parse(line) } catch { continue }
    inFlight++
    try {
      const result = await handle(msg)
      if (msg.id !== undefined && result !== null) write({ jsonrpc: '2.0', id: msg.id, result })
    } catch (err) {
      if (msg.id !== undefined) {
        write({ jsonrpc: '2.0', id: msg.id, error: { code: -32000, message: String(err.message || err) } })
      }
    } finally {
      inFlight--
      settle()
    }
  }
  draining = false
  settle()
})

// Stdin closing means the client is done, but a tool call may still be running
// (image generation, a screenshot) — drain before exiting.
process.stdin.on('end', () => { stdinEnded = true; settle() })

// keep a stable reference so bundlers/linters see ANIMS is intentionally exported through list_animations
void ANIMS
