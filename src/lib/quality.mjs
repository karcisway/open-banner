// Shared quality policy for the editor, the local validation bridge, and MCP.
// Keep this module browser-safe: it deliberately contains no DOM or Node APIs.

export const QUALITY_VERSION = 1
export const MIN_TEXT_FONT_SIZE_PX = 10
export const MIN_TEXT_LINE_HEIGHT_PX = 8
export const NARROW_STRIP_MAX_HEIGHT_PX = 120
export const MOTION_SAMPLE_STEP_MS = 250
export const RANDOM_MOTION_SAMPLE_COUNT = 5
export const MIN_TEXT_GAP_PX = 4
export const MIN_TEXT_FRAME_MARGIN_PX = 5

export function isNarrowHorizontalSize({ width, height, w, h } = {}) {
  const sizeWidth = Number(width ?? w)
  const sizeHeight = Number(height ?? h)
  return Number.isFinite(sizeWidth)
    && Number.isFinite(sizeHeight)
    && sizeHeight > 0
    && sizeHeight <= NARROW_STRIP_MAX_HEIGHT_PX
    && sizeWidth > sizeHeight
}

/**
 * Keep a minimum 5px text-safe area on every format. Larger canvases get a
 * little more breathing room, capped so the rule never consumes the layout.
 */
export function textFrameMarginForSize({ width, height, w, h } = {}) {
  const sizeWidth = Number(width ?? w)
  const sizeHeight = Number(height ?? h)
  const shortest = Math.min(sizeWidth, sizeHeight)
  if (!Number.isFinite(shortest) || shortest <= 0) return MIN_TEXT_FRAME_MARGIN_PX
  return Math.max(MIN_TEXT_FRAME_MARGIN_PX, Math.min(8, Math.round(shortest * .02)))
}

/** Return the smallest axis-aligned overlap between two measured rectangles. */
export function rectOverlap(left, right, tolerance = 1) {
  if (!left || !right) return null
  const overlap = {
    left: Math.max(left.left, right.left),
    top: Math.max(left.top, right.top),
    right: Math.min(left.right, right.right),
    bottom: Math.min(left.bottom, right.bottom),
  }
  overlap.width = overlap.right - overlap.left
  overlap.height = overlap.bottom - overlap.top
  return overlap.width > tolerance && overlap.height > tolerance ? overlap : null
}

/**
 * Sample the complete first pass and the complete final pass. The first pass
 * catches entrance collisions; the final pass catches stale forwards-fill
 * animations left behind by previous loops.
 */
export function timelineSampleTimes(duration, passes = 1, step = MOTION_SAMPLE_STEP_MS, options = {}) {
  const total = Math.max(0, Number(duration) || 0)
  const count = Math.max(1, Math.round(Number(passes) || 1))
  const interval = Math.max(50, Number(step) || MOTION_SAMPLE_STEP_MS)
  if (!total) return [0]

  const offsets = count > 1 ? [0, (count - 1) * total] : [0]
  const times = new Set()
  const add = (time) => {
    const numeric = Math.round(Number(time))
    if (!Number.isFinite(numeric)) return
    times.add(Math.max(0, Math.min(count * total - 1, numeric)))
  }
  for (const offset of offsets) {
    for (let time = 0; time < total; time += interval) add(offset + time)
    add(offset + total - 1)
  }
  for (const time of options.boundaryTimes || []) add(time)

  const randomPoints = Math.max(0, Math.round(Number(options.randomPoints) || 0))
  let seed = (Number(options.seed) >>> 0) || 0x9e3779b9
  const nextRandom = () => {
    seed = (1664525 * seed + 1013904223) >>> 0
    return seed / 0x100000000
  }
  for (const offset of offsets) {
    for (let index = 0; index < randomPoints; index++) add(offset + Math.floor(nextRandom() * Math.max(1, total - 1)))
  }
  return [...times].sort((left, right) => left - right)
}

/** Return the stable on-screen interval represented by one timeline entry. */
export function timingWindow(entry = {}, total = 0) {
  const duration = Math.max(1, Number(total) || 1)
  const startMs = Math.max(0, Math.min(duration - 1, Number(entry.startMs) || 0))
  const endMs = Math.max(startMs + 1, Math.min(duration, Number.isFinite(Number(entry.endMs)) ? Number(entry.endMs) : duration))
  return { startMs, endMs }
}

export function timingWindowsOverlap(left, right) {
  return Boolean(left && right) && Math.max(left.startMs, right.startMs) < Math.min(left.endMs, right.endMs)
}

function rectBounds(rect) {
  if (!rect) return null
  if (Array.isArray(rect)) {
    const boxes = rect.map(rectBounds).filter(Boolean)
    if (!boxes.length) return null
    return boxes.reduce((out, box) => ({
      left: Math.min(out.left, box.left), top: Math.min(out.top, box.top),
      right: Math.max(out.right, box.right), bottom: Math.max(out.bottom, box.bottom),
    }), { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity })
  }
  const left = Number(rect.left ?? rect.x)
  const top = Number(rect.top ?? rect.y)
  const right = Number(rect.right ?? (Number.isFinite(Number(rect.width ?? rect.w)) ? left + Number(rect.width ?? rect.w) : NaN))
  const bottom = Number(rect.bottom ?? (Number.isFinite(Number(rect.height ?? rect.h)) ? top + Number(rect.height ?? rect.h) : NaN))
  if (![left, top, right, bottom].every(Number.isFinite)) return null
  return { left, top, right, bottom }
}

/** Return the shortest edge-to-edge distance between two rectangles. */
export function rectGap(left, right) {
  const a = rectBounds(left)
  const b = rectBounds(right)
  if (!a || !b) return null
  const horizontal = Math.max(a.left - b.right, b.left - a.right, 0)
  const vertical = Math.max(a.top - b.bottom, b.top - a.bottom, 0)
  if (horizontal && vertical) return Math.hypot(horizontal, vertical)
  return Math.max(horizontal, vertical)
}

/** Return the smallest gap between any pair of text line boxes. */
export function nearestRectGap(leftRects = [], rightRects = []) {
  let nearest = Infinity
  for (const left of leftRects) for (const right of rightRects) {
    const gap = rectGap(left, right)
    if (gap != null) nearest = Math.min(nearest, gap)
  }
  return Number.isFinite(nearest) ? nearest : null
}

/** Return the text-safe sides violated by a rectangle inside a viewport. */
export function frameMarginViolation(rect, viewport, minimum = MIN_TEXT_FRAME_MARGIN_PX) {
  const box = rectBounds(rect)
  const view = rectBounds(viewport)
  if (!box || !view) return null
  const distances = {
    left: box.left - view.left,
    top: box.top - view.top,
    right: view.right - box.right,
    bottom: view.bottom - box.bottom,
  }
  const sides = Object.entries(distances).filter(([, distance]) => distance < minimum).map(([side]) => side)
  if (!sides.length) return null
  return {
    sides,
    minimum,
    distance: Math.min(...sides.map((side) => distances[side])),
  }
}

function movedRect(rect, dx, dy) {
  return { left: rect.left + dx, top: rect.top + dy, right: rect.right + dx, bottom: rect.bottom + dy }
}

/**
 * Find a small, viewport-safe translation for one colliding layer. This is a
 * proposal only: the LLM/editor can apply the delta or choose a new layout.
 */
export function suggestRelocation({ selector, layerRect, otherRect, occupiedRects = [], viewport, tolerance = 1, gap = MIN_TEXT_GAP_PX, frameMargin = 0 } = {}) {
  const own = rectBounds(layerRect)
  const other = rectBounds(otherRect)
  const view = rectBounds(viewport)
  if (!own || !other || !view) return null

  const inset = Math.max(0, Number(frameMargin) || 0)
  const safeView = {
    left: view.left + inset,
    top: view.top + inset,
    right: view.right - inset,
    bottom: view.bottom - inset,
  }
  if (safeView.right <= safeView.left || safeView.bottom <= safeView.top
    || own.right - own.left > safeView.right - safeView.left
    || own.bottom - own.top > safeView.bottom - safeView.top) return null
  const minDx = safeView.left - own.left
  const maxDx = safeView.right - own.right
  const minDy = safeView.top - own.top
  const maxDy = safeView.bottom - own.bottom
  const candidates = [
    { direction: 'right', dx: other.right - own.left + gap, dy: 0 },
    { direction: 'left', dx: other.left - own.right - gap, dy: 0 },
    { direction: 'down', dx: 0, dy: other.bottom - own.top + gap },
    { direction: 'up', dx: 0, dy: other.top - own.bottom - gap },
  ].map((candidate) => ({
    ...candidate,
    dx: Math.max(minDx, Math.min(maxDx, candidate.dx)),
    dy: Math.max(minDy, Math.min(maxDy, candidate.dy)),
  })).filter((candidate) => Math.abs(candidate.dx) + Math.abs(candidate.dy) > tolerance)

  const obstacles = [other, ...occupiedRects.map(rectBounds)].filter(Boolean)
  const safe = candidates.filter((candidate) => {
    const moved = movedRect(own, candidate.dx, candidate.dy)
    return !obstacles.some((obstacle) => {
      const distance = rectGap(moved, obstacle)
      return rectOverlap(moved, obstacle, tolerance) || (distance != null && distance < gap)
    })
  }).sort((a, b) => (Math.abs(a.dx) + Math.abs(a.dy)) - (Math.abs(b.dx) + Math.abs(b.dy)))
  const best = safe[0]
  if (!best) return null
  return {
    selector,
    direction: best.direction,
    delta: { x: Math.round(best.dx * 100) / 100, y: Math.round(best.dy * 100) / 100 },
    positionDeltaPct: {
      left: Math.round((best.dx / Math.max(1, view.right - view.left)) * 10000) / 100,
      top: Math.round((best.dy / Math.max(1, view.bottom - view.top)) * 10000) / 100,
    },
    confidence: 'heuristic',
    rationale: `translate the layer until its measured box clears the colliding layer and stays inside the viewport${inset ? ` with a ${inset}px text-safe frame margin` : ''}`,
  }
}

/** Find a safe inward move for a layer that is too close to a frame edge. */
export function suggestFrameMarginRelocation({ selector, layerRect, occupiedRects = [], viewport, frameMargin = MIN_TEXT_FRAME_MARGIN_PX, tolerance = 1, gap = MIN_TEXT_GAP_PX } = {}) {
  const own = rectBounds(layerRect)
  const view = rectBounds(viewport)
  if (!own || !view) return null
  const inset = Math.max(0, Number(frameMargin) || 0)
  const safeView = { left: view.left + inset, top: view.top + inset, right: view.right - inset, bottom: view.bottom - inset }
  if (safeView.right <= safeView.left || safeView.bottom <= safeView.top
    || own.right - own.left > safeView.right - safeView.left
    || own.bottom - own.top > safeView.bottom - safeView.top) return null
  const dx = own.left < safeView.left ? safeView.left - own.left : own.right > safeView.right ? safeView.right - own.right : 0
  const dy = own.top < safeView.top ? safeView.top - own.top : own.bottom > safeView.bottom ? safeView.bottom - own.bottom : 0
  if (Math.abs(dx) + Math.abs(dy) <= tolerance) return null
  const moved = movedRect(own, dx, dy)
  const occupied = occupiedRects.map(rectBounds).filter(Boolean)
  if (occupied.some((obstacle) => {
    const distance = rectGap(moved, obstacle)
    return rectOverlap(moved, obstacle, tolerance) || (distance != null && distance < gap)
  })) return null
  const direction = dx && dy ? 'inward' : dx > 0 ? 'right' : dx < 0 ? 'left' : dy > 0 ? 'down' : 'up'
  return {
    selector,
    direction,
    delta: { x: Math.round(dx * 100) / 100, y: Math.round(dy * 100) / 100 },
    positionDeltaPct: {
      left: Math.round((dx / Math.max(1, view.right - view.left)) * 10000) / 100,
      top: Math.round((dy / Math.max(1, view.bottom - view.top)) * 10000) / 100,
    },
    confidence: 'heuristic',
    rationale: `move the layer inward until it preserves the ${inset}px text-safe frame margin`,
  }
}

/**
 * Analyze stable geometry before a screenshot pass. Fragments are grouped by
 * direct layer so the result is actionable at the same selector level the
 * editor uses for position overrides.
 */
export function analyzePreflightCollisions(fragments = [], { viewport, tolerance = 1, gap = MIN_TEXT_GAP_PX, frameMargin = 0 } = {}) {
  const grouped = new Map()
  for (const fragment of fragments) {
    if (!fragment?.layerSelector || !fragment?.rects?.length) continue
    const textRect = rectBounds(fragment.rects)
    const layerRect = rectBounds(fragment.layerRect || textRect)
    if (!textRect || !layerRect) continue
    const current = grouped.get(fragment.layerSelector)
    if (!current) grouped.set(fragment.layerSelector, {
      selector: fragment.selector || fragment.layerSelector,
      layerSelector: fragment.layerSelector,
      rect: textRect,
      rects: [...fragment.rects],
      layerRect,
      text: fragment.text || '',
      timing: fragment.timing,
    })
    else {
      current.rect = rectBounds([current.rect, textRect])
      current.rects.push(...fragment.rects)
      current.layerRect = rectBounds([current.layerRect, layerRect])
      current.text = [current.text, fragment.text].filter(Boolean).join(' ').trim()
    }
  }

  const layers = [...grouped.values()]
  const collisions = []
  for (let index = 0; index < layers.length; index++) {
    for (let otherIndex = index + 1; otherIndex < layers.length; otherIndex++) {
      const left = layers[index]
      const right = layers[otherIndex]
      if (!timingWindowsOverlap(left.timing, right.timing)) continue
      const overlap = rectOverlap(left.rect, right.rect, tolerance)
      const gapBetween = overlap ? null : nearestRectGap(left.rects, right.rects)
      const tooClose = !overlap && gapBetween != null && gapBetween < gap
      if (!overlap && !tooClose) continue
      const occupied = layers
        .filter((_, candidateIndex) => candidateIndex !== index && candidateIndex !== otherIndex)
        .map((layer) => layer.layerRect)
      const suggestions = [
        suggestRelocation({ selector: left.layerSelector, layerRect: left.layerRect, otherRect: right.layerRect, occupiedRects: occupied, viewport, tolerance, gap, frameMargin }),
        suggestRelocation({ selector: right.layerSelector, layerRect: right.layerRect, otherRect: left.layerRect, occupiedRects: occupied, viewport, tolerance, gap, frameMargin }),
      ].filter(Boolean)
      collisions.push({
        type: overlap ? 'preflight-overlap' : 'preflight-text-gap',
        phase: 'preflight',
        selector: left.selector,
        otherSelector: right.selector,
        layerSelector: left.layerSelector,
        otherLayerSelector: right.layerSelector,
        text: left.text,
        otherText: right.text,
        overlap,
        gap: tooClose ? Math.round(gapBetween * 100) / 100 : null,
        timeWindow: {
          startMs: Math.max(left.timing.startMs, right.timing.startMs),
          endMs: Math.min(left.timing.endMs, right.timing.endMs),
        },
        resolution: suggestions.length ? 'auto-relocate' : 'layout-required',
        suggestions,
      })
    }
  }
  for (let index = 0; index < layers.length; index++) {
    const layer = layers[index]
    const margin = layer.rects.map((rect) => frameMarginViolation(rect, viewport, frameMargin)).find(Boolean)
    if (!margin) continue
    const occupied = layers.filter((_, candidateIndex) => candidateIndex !== index).map((candidate) => candidate.layerRect)
    const suggestion = suggestFrameMarginRelocation({ selector: layer.layerSelector, layerRect: layer.layerRect, occupiedRects: occupied, viewport, frameMargin, tolerance, gap })
    collisions.push({
      type: 'preflight-frame-margin',
      phase: 'preflight',
      selector: layer.selector,
      layerSelector: layer.layerSelector,
      text: layer.text,
      sides: margin.sides,
      minimum: margin.minimum,
      distance: margin.distance,
      timeWindow: layer.timing ? { startMs: layer.timing.startMs, endMs: layer.timing.endMs } : null,
      resolution: suggestion ? 'auto-relocate' : 'layout-required',
      suggestions: suggestion ? [suggestion] : [],
    })
  }
  return collisions
}

/**
 * A deterministic, human-readable two-scene split. It preserves word order
 * and favours a break near the middle, with punctuation as a nicer boundary.
 */
export function splitCopy(text) {
  const words = String(text || '').trim().split(/\s+/).filter(Boolean)
  if (words.length < 2) return [String(text || '').trim(), '']

  const total = words.join(' ').length
  const target = total / 2
  let best = 1
  let bestScore = Infinity
  for (let i = 1; i < words.length; i++) {
    const first = words.slice(0, i).join(' ')
    const score = Math.abs(first.length - target)
      + (/[,.;:!?]$/.test(first) ? -4 : 0)
      + (/^(and|or|but|e|o|ma|con|per|di|a|in|su)$/i.test(words[i]) ? 3 : 0)
    if (score < bestScore) {
      best = i
      bestScore = score
    }
  }
  return [words.slice(0, best).join(' '), words.slice(best).join(' ')]
}
