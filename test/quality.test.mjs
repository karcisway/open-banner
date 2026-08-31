import test from 'node:test'
import assert from 'node:assert/strict'
import { buildCssBlock, emptyState } from '../src/lib/emit.mjs'
import {
  MIN_TEXT_FONT_SIZE_PX,
  MIN_TEXT_LINE_HEIGHT_PX,
  MIN_TEXT_FRAME_MARGIN_PX,
  MIN_TEXT_GAP_PX,
  MOTION_SAMPLE_STEP_MS,
  analyzePreflightCollisions,
  frameMarginViolation,
  isNarrowHorizontalSize,
  rectGap,
  rectOverlap,
  splitCopy,
  textFrameMarginForSize,
  timelineSampleTimes,
} from '../src/lib/quality.mjs'
import { keyframeBody } from '../src/lib/animations.mjs'

test('quality policy defines readable text thresholds', () => {
  assert.equal(MIN_TEXT_FONT_SIZE_PX, 10)
  assert.equal(MIN_TEXT_LINE_HEIGHT_PX, 8)
  assert.equal(isNarrowHorizontalSize({ w: 320, h: 50 }), true)
  assert.equal(isNarrowHorizontalSize({ w: 728, h: 90 }), true)
  assert.equal(isNarrowHorizontalSize({ w: 728, h: 104 }), true)
  assert.equal(isNarrowHorizontalSize({ w: 300, h: 250 }), false)
})

test('motion sampling covers the first and final animation passes', () => {
  const samples = timelineSampleTimes(1000, 3, 250)
  assert.deepEqual(samples, [0, 250, 500, 750, 999, 2000, 2250, 2500, 2750, 2999])
  assert.equal(MOTION_SAMPLE_STEP_MS, 250)
})

test('motion sampling adds entrance boundaries and deterministic random pauses', () => {
  const options = { boundaryTimes: [333, 777], randomPoints: 3, seed: 42 }
  const first = timelineSampleTimes(1000, 1, 250, options)
  const second = timelineSampleTimes(1000, 1, 250, options)
  assert.deepEqual(first, second)
  assert.ok(first.includes(333))
  assert.ok(first.includes(777))
  assert.ok(first.length > 5)
})

test('rectangle overlap ignores touching edges and reports real collisions', () => {
  assert.equal(rectOverlap({ left: 0, top: 0, right: 10, bottom: 10 }, { left: 10, top: 0, right: 20, bottom: 10 }), null)
  assert.deepEqual(
    rectOverlap({ left: 0, top: 0, right: 10, bottom: 10 }, { left: 5, top: 4, right: 20, bottom: 20 }),
    { left: 5, top: 4, right: 10, bottom: 10, width: 5, height: 6 },
  )
})

test('text spacing policy keeps a size-aware frame margin and a 4px layer gap', () => {
  assert.equal(MIN_TEXT_GAP_PX, 4)
  assert.equal(MIN_TEXT_FRAME_MARGIN_PX, 5)
  assert.equal(textFrameMarginForSize({ width: 320, height: 50 }), 5)
  assert.equal(textFrameMarginForSize({ width: 300, height: 600 }), 6)
  assert.equal(rectGap({ left: 10, top: 10, right: 40, bottom: 20 }, { left: 43, top: 10, right: 70, bottom: 20 }), 3)
  assert.deepEqual(frameMarginViolation({ left: 2, top: 8, right: 42, bottom: 20 }, { left: 0, top: 0, right: 100, bottom: 100 }, 5)?.sides, ['left'])
})

test('preflight only reports collisions whose stable timing windows overlap', () => {
  const box = (left, top, right, bottom) => ({ left, top, right, bottom })
  const fragments = [
    { selector: '.copy-a', layerSelector: '.copy-a', rects: [box(10, 10, 90, 32)], layerRect: box(10, 10, 90, 32), timing: { startMs: 0, endMs: 900 }, text: 'A' },
    { selector: '.copy-b', layerSelector: '.copy-b', rects: [box(70, 10, 150, 32)], layerRect: box(70, 10, 150, 32), timing: { startMs: 400, endMs: 1300 }, text: 'B' },
    { selector: '.copy-c', layerSelector: '.copy-c', rects: [box(70, 10, 150, 32)], layerRect: box(70, 10, 150, 32), timing: { startMs: 1400, endMs: 1600 }, text: 'C' },
  ]
  const collisions = analyzePreflightCollisions(fragments, { viewport: box(0, 0, 300, 250) })
  assert.equal(collisions.length, 1)
  assert.equal(collisions[0].resolution, 'auto-relocate')
  assert.ok(collisions[0].suggestions[0].positionDeltaPct)
  assert.equal(collisions[0].timeWindow.startMs, 400)
  assert.equal(collisions[0].timeWindow.endMs, 900)
})

test('preflight catches near text layers and proposes moves inside the safe frame', () => {
  const box = (left, top, right, bottom) => ({ left, top, right, bottom })
  const collisions = analyzePreflightCollisions([
    { selector: '.copy-a', layerSelector: '.copy-a', rects: [box(10, 10, 50, 20)], layerRect: box(10, 10, 50, 20), timing: { startMs: 0, endMs: 1000 }, text: 'A' },
    { selector: '.copy-b', layerSelector: '.copy-b', rects: [box(53, 10, 90, 20)], layerRect: box(53, 10, 90, 20), timing: { startMs: 0, endMs: 1000 }, text: 'B' },
    { selector: '.copy-edge', layerSelector: '.copy-edge', rects: [box(1, 40, 20, 50)], layerRect: box(1, 40, 20, 50), timing: { startMs: 0, endMs: 1000 }, text: 'Edge' },
  ], { viewport: box(0, 0, 100, 100), gap: 4, frameMargin: 5 })
  assert.equal(collisions.filter((collision) => collision.type === 'preflight-text-gap').length, 1)
  const margin = collisions.find((collision) => collision.type === 'preflight-frame-margin')
  assert.deepEqual(margin.sides, ['left'])
  assert.equal(margin.resolution, 'auto-relocate')
  assert.ok(margin.suggestions[0].delta.x > 0)
})

test('copy split preserves all words for two readable scenes', () => {
  const copy = 'Built for the long way round and ready for every journey.'
  const [first, second] = splitCopy(copy)
  assert.ok(first)
  assert.ok(second)
  assert.equal(first + ' ' + second, copy)
})

test('final stop frame omits the last-pass exit animation', () => {
  const state = emptyState()
  state.timeline = { duration: 1000, loopEnd: 600, loops: 2 }
  state.overrides.default['.scene > div.copy:nth-child(1)'] = {
    in: { preset: 'fade-in', delay: 0, duration: 100 },
    out: { preset: 'fade-out', delay: 400, duration: 100 },
  }
  const css = buildCssBlock(state)
  assert.match(css, /ob-scene-div-copy-nth-child-1-default-in 100ms 1000ms/)
  assert.match(css, /ob-scene-div-copy-nth-child-1-default-out 100ms 400ms/)
  assert.doesNotMatch(css, /ob-scene-div-copy-nth-child-1-default-out 100ms 1400ms/)
})

test('wipe entrances restore opacity when loops replay after an exit', () => {
  assert.match(keyframeBody('wipe-in-left'), /opacity: 0/)
  assert.match(keyframeBody('wipe-in-left'), /opacity: 1/)
  assert.match(keyframeBody('wipe-in-up'), /opacity: 0/)
  assert.match(keyframeBody('wipe-in-up'), /opacity: 1/)
})
