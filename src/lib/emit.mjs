// The CSS emitter and the on-disk state format.
//
// One emitter, shared by the browser editor and the MCP server, so a creative
// edited by a person and a creative edited by an agent produce byte-identical
// output. Only keyframes actually referenced by an element are emitted — the
// rest of the animation library never reaches the export.

import { keyframeBody, suggestedEase, AMBIENT_WINDOW_MS } from './animations.mjs'
import { QUALITY_VERSION } from './quality.mjs'

export const BP_MEDIA = {
  default: null,
  breakpoint1: '@media (max-height: 100px)',
  breakpoint2: '@media (max-aspect-ratio: 3/5)',
}

export const STATE_ID = 'open-banner-state'
export const STYLE_ID = 'open-banner-overrides'
export const CSS_MARKER = '/* === open-banner overrides === */'

export function emptyState() {
  return {
    version: 2,
    // loopEnd is the editor's rest marker. The exported loop repeats the full
    // authored timeline for the requested passes, then the final pass holds;
    // this keeps the stop frame complete even when the marker is near the end.
    // loopEnd null means "never decided" — the editor places it a second before
    // the end on load. 0 means the author deliberately removed it.
    timeline: { duration: 8000, loop: 'once', loopEnd: null, loops: 3 },
    // A creative always has a real final frame. Repeated passes may still use
    // exits, but the last pass keeps its copy visible so the ad never lands
    // on an empty or partially animated result.
    quality: { version: QUALITY_VERSION, stopFrame: 'final', autoSplitNarrow: true },
    // Shared timing preserves the original editor behaviour. In per-size mode
    // each declared format can keep its own duration and loop mark.
    timelineMode: 'shared',
    timelineBySize: {},
    sizes: null, // the resolutions this creative ships; seeded from its files
    overrides: { default: {}, breakpoint1: {}, breakpoint2: {} },
    text: {},
    images: {},
  }
}

function clone(value) {
  return value == null ? value : JSON.parse(JSON.stringify(value))
}

/** Return the timeline that should be emitted for one concrete ad format. */
export function timelineForSize(state, sizeKey) {
  const base = clone(state?.timeline || emptyState().timeline)
  if (state?.timelineMode !== 'per-size' || !sizeKey) return base
  return { ...base, ...(state?.timelineBySize?.[sizeKey] || {}) }
}

/** Clone a state and select the concrete format's timeline for emission. */
export function stateForSize(state, sizeKey) {
  const out = clone(state || emptyState())
  out.quality = { ...emptyState().quality, ...(out.quality || {}) }
  out.timeline = timelineForSize(out, sizeKey)
  if (sizeKey) {
    for (const bp of ['default', 'breakpoint1', 'breakpoint2']) {
      for (const entry of Object.values(out.overrides?.[bp] || {})) {
        const sized = entry?.fontSizeBySize?.[sizeKey]
        if (sized != null && Number.isFinite(Number(sized))) entry.fontSize = Number(sized)
      }
    }
  }
  return out
}

export function sanitize(sel) {
  return sel.replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-+|-+$/g, '')
}

function round(n) {
  return Math.round(n * 100) / 100
}

/** `name dur delay [iterations alternate] fill ease`, built from the pieces so
 *  a part can be re-emitted at a shifted delay when the loop is expanded. */
function shorthandOf(part, delay, fill) {
  const timing = `${part.name} ${part.duration}ms ${Math.round(delay)}ms`
  if (part.iterations) return `${timing} ${part.iterations} alternate ${part.ease}`
  return `${timing} ${fill || part.fill} ${part.ease}`
}

function animPart(base, slot, spec) {
  if (!spec || !spec.preset || spec.preset === 'none') return null
  const body = keyframeBody(spec.preset, spec.opts || {})
  if (!body) return null
  const name = `${base}-${slot}`
  const ease = spec.ease || suggestedEase(spec.preset) || (slot === 'in' ? 'ease-out' : 'ease-in')
  const duration = Math.max(1, Math.round(spec.duration))
  const delay = Math.round(spec.delay || 0)
  const keyframes = `@keyframes ${name} { ${body} }\n`
  // An ambient loop runs while the layer sits on screen. It carries no fill
  // mode, so the entrance still owns the transform until the loop's delay
  // expires, and a finite iteration count keeps the ad inside Google's rule
  // that an ad's motion has to stop within 30 seconds.
  if (slot === 'amb') {
    const iterations = Math.max(1, Math.ceil((AMBIENT_WINDOW_MS - delay) / duration))
    return { keyframes, name, duration, delay, ease, iterations, ambient: true, slot }
  }
  // `in` needs backwards fill so the layer sits hidden at its 0% frame before
  // its delay elapses. `out` must NOT backward-fill: it sits later in the
  // `animation` shorthand than `in`, so if it also backward-filled, its own
  // 0% frame (the resting, visible state) would win the cascade for the
  // entire pre-exit window and stomp the entrance's hidden state — the layer
  // would show at full opacity from time zero instead of animating in.
  return { keyframes, name, duration, delay, ease, fill: slot === 'out' ? 'forwards' : 'both', slot }
}

/**
 * When the layer is on screen. This is plain visibility scheduling, deliberately
 * separate from the entrance/exit presets: dragging a clip's ends on the
 * timeline retimes the reveal, it does not invent a fade. A 1ms animation with
 * `both` fill is the trick — before its delay the backwards fill holds the
 * `from` frame, after it the forwards fill holds the `to` frame.
 */
function visParts(base, entry, total) {
  const parts = []
  if (entry.startMs > 0) {
    parts.push({
      keyframes: `@keyframes ${base}-show { from { visibility: hidden; } to { visibility: visible; } }\n`,
      name: `${base}-show`, duration: 1, delay: Math.round(entry.startMs), ease: 'linear', fill: 'both', slot: 'visibility-start',
    })
  }
  if (entry.endMs != null && (!total || entry.endMs < total)) {
    parts.push({
      keyframes: `@keyframes ${base}-hide { from { visibility: visible; } to { visibility: hidden; } }\n`,
      name: `${base}-hide`, duration: 1, delay: Math.round(entry.endMs), ease: 'linear', fill: 'both', slot: 'visibility-end',
    })
  }
  return parts
}

/**
 * Expand one pass of the timeline into the looped export.
 *
 * Every pass plays the *entire* authored timeline — the loop mark is a rest
 * marker (where the ad settles, and where `settleTime()` in the editor lands
 * a fresh load), not a cut point: an early pass that stopped there instead of
 * finishing the animation would restart mid-motion, which reads as a glitch,
 * not a loop. So every non-ambient part re-emits once per pass at
 * `delay + k * total`, and every copy after the very first is forced to
 * `forwards` fill — a later copy with backwards fill would snap the layer to
 * its start frame from time zero and win, because it sits later in the
 * animation list.
 *
 * The copies are grouped *by pass* (all of pass 0, then all of pass 1, …),
 * not by part (all of `in`, then all of `out`) — CSS gives the same-property
 * win to whichever animation is later in the `animation` list among those
 * currently in effect, and a `forwards` fill never expires. Grouped by part,
 * pass 0's `out` would sit after every pass's `in` in the list and would
 * therefore keep permanently winning over each later entrance once both are
 * simultaneously forward-filling — the layer would fade out once and then
 * never fade back in. Grouped by pass, each pass's `in` sits right after the
 * previous pass's `out`, so it reclaims the property when it completes, the
 * way entrance beats a stale exit within a single ordinary pass.
 */
function expandParts(parts, loop) {
  const passes = loop ? loop.passes : 1
  const preserveFinalStopFrame = loop?.stopFrame !== false
  const keepPartAtFinal = (part, isFinal) => !(preserveFinalStopFrame && isFinal
    && (part.slot === 'out' || part.slot === 'visibility-end'))
  if (passes < 2) return parts
    .filter((part) => keepPartAtFinal(part, true))
    .map((part) => shorthandOf(part, part.delay))
  const { total } = loop
  const ambient = parts.filter((part) => part.ambient)
  const repeatable = parts.filter((part) => !part.ambient)
  const out = []
  for (let k = 0; k < passes; k++) {
    const isFinal = k === passes - 1
    for (const part of repeatable) {
      if (!keepPartAtFinal(part, isFinal)) continue
      out.push(shorthandOf(part, part.delay + k * total, k === 0 ? part.fill : 'forwards'))
    }
  }
  for (const part of ambient) out.push(shorthandOf(part, part.delay))
  return out
}

/**
 * How many times the full timeline repeats. `loops: 0` means "as many as
 * fit", and any explicit count is still capped by the 30s motion rule, so the
 * export can never claim more passes than a banner is allowed to play.
 */
export function loopPassesOf(state) {
  const total = state?.timeline?.duration || 0
  const loopEnd = state?.timeline?.loopEnd || 0
  if (!(loopEnd > 0) || !(total > 0)) return 1
  const fits = Math.max(1, Math.floor(AMBIENT_WINDOW_MS / total))
  const chosen = Math.round(state?.timeline?.loops || 0)
  return chosen > 0 ? Math.min(chosen, fits) : fits
}

/** How long the exported ad is in motion — Google caps this at 30 seconds. */
export function motionLength(state) {
  const total = state?.timeline?.duration || 0
  return total * loopPassesOf(state)
}

export function ruleFor(selector, entry, bp, total, loop) {
  const base = `ob-${sanitize(selector)}-${bp}`
  let decls = ''
  // A layer the ad laid out in normal flow ignores left/top until it is taken
  // out of flow, so a drag on such an element records this alongside them.
  if (entry.absolute) decls += '  position: absolute;\n'
  if (entry.left != null) decls += `  left: ${round(entry.left)}%;\n`
  if (entry.top != null) decls += `  top: ${round(entry.top)}%;\n`
  if (entry.width != null) decls += `  width: ${round(entry.width)}%;\n`
  if (entry.height != null) decls += `  height: ${round(entry.height)}%;\n`
  if (entry.zIndex != null) decls += `  z-index: ${entry.zIndex};\n`
  // set only by dragging a resize handle on a text/button/rounded layer — see
  // startTransform() in engine.js, which scales these alongside width/height
  // so a bigger box doesn't leave the text (or a pill's corners) behind
  if (entry.fontSize != null) decls += `  font-size: ${round(entry.fontSize)}px;\n`
  if (['inline', 'block', 'inline-block', 'none'].includes(entry.display)) decls += `  display: ${entry.display};\n`
  if (entry.radius != null) decls += `  border-radius: ${round(entry.radius)}px;\n`
  // Rotation rides in a custom property because every animation preset composes
  // its own transform with `var(--ob-rot,)` — otherwise the running animation
  // would overwrite the rotation the transform box set.
  if (entry.rotate) {
    decls += `  --ob-rot: rotate(${round(entry.rotate)}deg);\n`
    decls += '  transform: var(--ob-rot);\n'
  }

  // ambient last: where it overlaps an entrance or exit, the later one wins
  const parts = [
    animPart(base, 'in', entry.in),
    animPart(base, 'out', entry.out),
    animPart(base, 'amb', entry.amb),
  ].filter(Boolean)
  const all = [...parts, ...visParts(base, entry, total)]
  let keyframes = ''
  if (all.length) {
    keyframes = all.map((p) => p.keyframes).join('')
    decls += `  animation: ${expandParts(all, loop).join(', ')};\n`
  }
  if (!decls) return ''
  return `${keyframes}${selector} {\n${decls}}\n`
}

function indent(s) {
  return s.split('\n').filter(Boolean).map((l) => '  ' + l).join('\n') + '\n'
}

export function buildCssBlock(state) {
  const ov = state?.overrides || {}
  const total = state?.timeline?.duration
  const loop = {
    total: total || 0,
    passes: loopPassesOf(state),
    stopFrame: state?.quality?.stopFrame !== 'none',
  }
  let out = ''
  for (const [selector, entry] of Object.entries(ov.default || {})) out += ruleFor(selector, entry, 'default', total, loop)
  for (const bp of ['breakpoint1', 'breakpoint2']) {
    let inner = ''
    for (const [selector, entry] of Object.entries(ov[bp] || {})) inner += ruleFor(selector, entry, bp, total, loop)
    if (inner) out += `${BP_MEDIA[bp]} {\n${indent(inner)}}\n`
  }
  return out
}

// --- HTML round-trip (string level, so Node and the browser agree) ----------

export function readStateFromHtml(html) {
  const m = html.match(new RegExp(`<script[^>]*id=["']${STATE_ID}["'][^>]*>([\\s\\S]*?)</script>`, 'i'))
  if (!m) return null
  try { return migrate(JSON.parse(m[1])) } catch { return null }
}

/** v1 stored a single `anim` with fromx/fromy/fade; map it onto the In slot. */
export function migrate(state) {
  if (!state) return state
  if (state.version >= 2) {
    state.timelineMode = state.timelineMode || 'shared'
    state.timelineBySize = state.timelineBySize || {}
    state.quality = { ...emptyState().quality, ...(state.quality || {}) }
    return state
  }
  for (const bp of Object.keys(state.overrides || {})) {
    for (const entry of Object.values(state.overrides[bp])) {
      if (entry.anim && !entry.in) {
        entry.in = {
          preset: 'custom',
          delay: entry.anim.delay ?? 0,
          duration: entry.anim.duration ?? 500,
          ease: entry.anim.ease || 'ease-out',
          opts: { fromx: entry.anim.fromx ?? 0, fromy: entry.anim.fromy ?? 10, fade: entry.anim.fade !== false },
        }
      }
      delete entry.anim
    }
  }
  state.version = 2
  state.timelineMode = state.timelineMode || 'shared'
  state.timelineBySize = state.timelineBySize || {}
  state.quality = { ...emptyState().quality, ...(state.quality || {}) }
  return state
}

function replaceOrInsert(html, tagRe, replacement) {
  if (tagRe.test(html)) return html.replace(tagRe, replacement)
  if (/<\/head>/i.test(html)) return html.replace(/<\/head>/i, `${replacement}\n</head>`)
  return html + '\n' + replacement
}

/**
 * Write the emitted CSS and the editor state into an HTML file. Both blocks are
 * idempotent: saving again replaces them rather than stacking copies.
 * `stripEditorState` in lib.mjs removes the state block again on export.
 */
export function applyStateToHtml(html, state, selectedSize = null) {
  const emittedState = selectedSize ? stateForSize(state, selectedSize) : state
  const css = buildCssBlock(emittedState)
  let out = html
  out = replaceOrInsert(
    out,
    new RegExp(`<style[^>]*id=["']${STYLE_ID}["'][^>]*>[\\s\\S]*?</style>`, 'i'),
    `<style id="${STYLE_ID}">\n${css}</style>`,
  )
  out = replaceOrInsert(
    out,
    new RegExp(`<script[^>]*id=["']${STATE_ID}["'][^>]*>[\\s\\S]*?</script>`, 'i'),
    `<script type="application/json" id="${STATE_ID}">${JSON.stringify(emittedState)}</script>`,
  )
  return out
}

/** Merge a partial state (an agent's patch) into a full one, entry by entry. */
export function mergeState(base, patch) {
  const out = base || emptyState()
  if (patch.timeline) out.timeline = { ...out.timeline, ...patch.timeline }
  if (patch.timelineMode) out.timelineMode = patch.timelineMode
  if (patch.timelineBySize) out.timelineBySize = { ...(out.timelineBySize || {}), ...clone(patch.timelineBySize) }
  if (patch.sizes) out.sizes = patch.sizes
  if (patch.quality) out.quality = { ...emptyState().quality, ...(out.quality || {}), ...clone(patch.quality) }
  for (const bp of ['default', 'breakpoint1', 'breakpoint2']) {
    for (const [sel, entry] of Object.entries(patch.overrides?.[bp] || {})) {
      const current = out.overrides[bp][sel] || {}
      const merged = { ...current, ...entry }
      if (entry.fontSizeBySize) merged.fontSizeBySize = { ...(current.fontSizeBySize || {}), ...clone(entry.fontSizeBySize) }
      out.overrides[bp][sel] = merged
    }
  }
  Object.assign(out.text, patch.text || {})
  Object.assign(out.images, patch.images || {})
  if (!out.timelineMode) out.timelineMode = 'shared'
  if (!out.timelineBySize) out.timelineBySize = {}
  if (!out.quality) out.quality = { ...emptyState().quality }
  return out
}
