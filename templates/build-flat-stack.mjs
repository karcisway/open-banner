// Generates the five size files for this template.
//
// The staged animation lives in the open-banner state block, and the CSS beside
// it is emitted by the editor's own emitter — so opening any of these files in
// the editor shows exactly the timeline that produced them, with no drift
// between what the file plays and what the editor thinks it plays.
//
//   node templates/build-flat-stack.mjs
//
// It lives outside the template folder so it never gets copied into an ad.

import { writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { emptyState, buildCssBlock, loopPassesOf } from '../emit.mjs'
import { defaultsFor, suggestedEase } from '../animations.mjs'

const here = path.join(path.dirname(fileURLToPath(import.meta.url)), 'flat-stack')

const SIZES = [
  { w: 300, h: 250 },
  { w: 336, h: 280 },
  { w: 300, h: 600 },
  { w: 320, h: 50 },
  { w: 728, h: 90 },
]

// DOM order is layer order, and every one of these is a direct child of .scene:
// no groups, so each is its own editable layer at every size.
const LAYERS = [
  { tag: 'img', cls: 'art', html: '<img class="art" src="assets/art.svg" alt="">' },
  { tag: 'div', cls: 'wash', html: '<div class="wash" aria-hidden="true"></div>' },
  { tag: 'div', cls: 'brand', html: '<div class="brand">Northwind<b>.</b></div>' },
  { tag: 'div', cls: 'kicker', html: '<div class="kicker">New season</div>' },
  { tag: 'div', cls: 'rule', html: '<div class="rule" aria-hidden="true"></div>' },
  { tag: 'h1', cls: 'headline', html: '<h1 class="headline">Built for the long way round.</h1>' },
  { tag: 'div', cls: 'subline', html: '<div class="subline">Field-tested kit, shipped free over €80.</div>' },
  { tag: 'span', cls: 'cta', html: '<span class="cta">Shop the range ↗</span>' },
  { tag: 'div', cls: 'badge', html: '<div class="badge">-20%</div>' },
]

const sel = (i) => `.scene > ${LAYERS[i].tag}.${LAYERS[i].cls}:nth-child(${i + 1})`

const spec = (slot, preset, delay, duration, opts = {}) => ({
  preset,
  delay,
  duration,
  ease: suggestedEase(preset) || (slot === 'in' ? 'ease-out' : 'ease-in'),
  opts: { ...defaultsFor(preset), ...opts },
})

const DURATION = 7000
const LOOP_END = 5200 // the composition is whole from ~2.1s to here

// [entrance, exit] per layer. Entrances cascade back to front; exits leave in
// the same order, all of them past the loop mark so every repeat of the body
// ends on the finished creative and the wind-down plays once.
const STAGE = [
  ['fade-in', 0, 700, 'fade-out', 5320, 420],
  ['fade-in', 120, 600, 'fade-out', 5400, 420],
  ['slide-in-up', 320, 500, 'slide-out-up', 5480, 380],
  ['slide-in-up', 520, 460, 'slide-out-up', 5560, 380],
  ['wipe-in-left', 700, 420, 'wipe-out-right', 5640, 340],
  ['slide-in-up', 860, 560, 'slide-out-down', 5720, 400],
  ['slide-in-up', 1120, 520, 'slide-out-down', 5800, 400],
  ['pop-in', 1360, 520, 'shrink-out', 5900, 400],
  ['zoom-in', 1600, 460, 'fade-out', 5980, 360],
]

function buildState() {
  const state = emptyState()
  state.timeline = { duration: DURATION, loop: 'once', loopEnd: LOOP_END, loops: 3 }
  LAYERS.forEach((layer, i) => {
    const [inPreset, inDelay, inDur, outPreset, outDelay, outDur] = STAGE[i]
    const entry = {
      in: spec('in', inPreset, inDelay, inDur),
      out: spec('out', outPreset, outDelay, outDur),
    }
    // the art breathes for as long as it is on screen
    if (layer.cls === 'art') {
      entry.amb = { preset: 'slow-zoom', delay: inDelay + inDur, duration: 6000, ease: 'ease-in-out', opts: defaultsFor('slow-zoom') }
    }
    state.overrides.default[sel(i)] = entry
  })
  return state
}

function page(state, css, { w, h }) {
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="ad.size" content="width=${w},height=${h}">
    <title>Northwind — new season</title>
    <style>html,body{width:${w}px;height:${h}px}</style>
    <link rel="stylesheet" href="style.css">
  <style id="open-banner-overrides">
${css}</style>
<script type="application/json" id="open-banner-state">${JSON.stringify(state)}</script>
</head>
  <body>
    <a id="ad" class="ad" href="https://example.com/" target="_blank" rel="noopener" aria-label="Northwind — new season">
      <div class="scene">
        ${LAYERS.map((l) => l.html).join('\n        ')}
      </div>
    </a>
    <script src="main.js" defer></script>
  </body>
</html>
`
}

const state = buildState()
const css = buildCssBlock(state)
for (const size of SIZES) {
  await writeFile(path.join(here, `${size.w}x${size.h}.html`), page(state, css, size), 'utf8')
}
console.log(`wrote ${SIZES.length} sizes · ${LAYERS.length} layers · ${loopPassesOf(state)} loop passes`)
