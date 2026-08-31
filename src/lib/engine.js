// Open Banner editor. Loaded as a module so it can share the animation library
// and the CSS emitter with the MCP server — an agent's edit and a human's edit
// produce the same file.

import { presetsFor, defaultsFor, suggestedEase, ANIMS, keyframeBody } from './animations.mjs'
import {
  emptyState, buildCssBlock, applyStateToHtml, readStateFromHtml, mergeState, stateForSize, CSS_MARKER,
} from './emit.mjs'
import {
  MIN_TEXT_FONT_SIZE_PX, MIN_TEXT_LINE_HEIGHT_PX, isNarrowHorizontalSize, splitCopy,
} from './quality.mjs'
import {
  WEB_MODE, appUrl, bufferToDataUrl, fileToDataUrl, getWebFile, getWebProject, listWebAds, listWebFiles,
  putWebFile, putWebProject, staticManifest, webAssets, webBudget, htmlWithBase,
} from './web-storage.js'

// Ported near-verbatim from the pre-Svelte editor.js. Svelte components
// render the markup (real DOM, same ids); this module wires all the
// behavior against those ids exactly as before, once the DOM exists.
//
// The editor is intentionally imperative, so its listeners need a lifecycle
// of their own when a Svelte component is hot-swapped. Keeping the disposer
// here lets App.svelte tear down and rebind the engine without a page reload.
let activeEngineDispose = null

export function disposeEngine() {
  activeEngineDispose?.()
  activeEngineDispose = null
}

export function initEngine({ bootstrap = true } = {}) {
disposeEngine()
const $ = (id) => document.getElementById(id)
const listeners = []
let disposed = false
const on = (target, type, listener, options) => {
  if (!target?.addEventListener) return
  target.addEventListener(type, listener, options)
  listeners.push(() => target.removeEventListener(type, listener, typeof options === 'boolean' ? options : options?.capture))
}
let previewObserver = null
let rulerObserver = null
let liveEvents = null
let hmrSnapshot = null
try {
  hmrSnapshot = window.__openBannerHmrSnapshot || null
  delete window.__openBannerHmrSnapshot
} catch {}
const previousSession = !bootstrap ? hmrSnapshot : null
let restoreHmrState = Boolean(previousSession)

/**
 * Inline SVG icon set. Line icons on `currentColor` read at 14px in a way
 * emoji and box-drawing glyphs do not — those render at a different weight per
 * platform and made the layer list look like mojibake.
 */
const ICONS = (() => {
  const wrap = (body, fill = 'none') =>
    `<svg class="ico" viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" fill="${fill}" stroke="currentColor"`
    + ` stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`
  return {
    text: wrap('<path d="M3.5 4.5V3h9v1.5M8 3v10M6 13h4"/>'),
    image: wrap('<rect x="2" y="3" width="12" height="10" rx="1.5"/><circle cx="5.75" cy="6.5" r="1"/><path d="m2.5 11.5 3-3 3 2.5 2-1.5 3 2.5"/>'),
    gradient: wrap('<rect x="2" y="3" width="12" height="10" rx="1.5"/><path d="M4 11.5 12.5 4M6.5 12.5 13.5 6M2.5 9 8.5 3.5" stroke-width="1"/>'),
    vector: wrap('<path d="M8 2.5 13.5 8 8 13.5 2.5 8Z"/><circle cx="8" cy="8" r="1.25" stroke-width="1"/>'),
    video: wrap('<rect x="2" y="3.5" width="12" height="9" rx="1.5"/><path d="m6.75 6.25 3.5 1.75-3.5 1.75Z"/>'),
    button: wrap('<rect x="1.5" y="5" width="13" height="6" rx="3"/><path d="M5.5 8h5" stroke-width="1"/>'),
    fill: wrap('<rect x="2.5" y="2.5" width="11" height="11" rx="2" fill="currentColor" opacity=".55"/>'),
    group: wrap('<rect x="2.5" y="2.5" width="11" height="11" rx="2" stroke-dasharray="2.5 2"/>'),
    eye: wrap('<path d="M1.5 8S4 3.75 8 3.75 14.5 8 14.5 8 12 12.25 8 12.25 1.5 8 1.5 8Z"/><circle cx="8" cy="8" r="1.9"/>'),
    eyeOff: wrap('<path d="M3 3l10 10M6.3 6.4A2 2 0 0 0 8 10a2 2 0 0 0 1.65-.85"/><path d="M4.2 4.6C2.6 5.7 1.5 8 1.5 8s2.5 4.25 6.5 4.25c1.2 0 2.2-.28 3.1-.72M12.4 10.2c1.3-1.05 2.1-2.2 2.1-2.2S12 3.75 8 3.75c-.5 0-.97.06-1.4.17"/>'),
    drag: wrap('<circle cx="6" cy="4" r=".9" fill="currentColor"/><circle cx="10" cy="4" r=".9" fill="currentColor"/><circle cx="6" cy="8" r=".9" fill="currentColor"/><circle cx="10" cy="8" r=".9" fill="currentColor"/><circle cx="6" cy="12" r=".9" fill="currentColor"/><circle cx="10" cy="12" r=".9" fill="currentColor"/>'),
    play: wrap('<path d="M5 3.25 12.5 8 5 12.75Z" fill="currentColor"/>'),
    pause: wrap('<path d="M6 3.5v9M10 3.5v9"/>'),
    stop: wrap('<rect x="4" y="4" width="8" height="8" rx="1" fill="currentColor"/>'),
    settle: wrap('<path d="M2.5 8h8M7.5 4.5 11 8l-3.5 3.5M13.5 3.5v9"/>'),
    zoomIn: wrap('<circle cx="7" cy="7" r="4.5"/><path d="M10.5 10.5 14 14M7 5.25v3.5M5.25 7h3.5"/>'),
    zoomOut: wrap('<circle cx="7" cy="7" r="4.5"/><path d="M10.5 10.5 14 14M5.25 7h3.5"/>'),
    loop: wrap('<path d="M3 6.5A2.5 2.5 0 0 1 5.5 4h5.5M13 9.5A2.5 2.5 0 0 1 10.5 12H5M9 2l2 2-2 2M7 10l-2 2 2 2"/>'),
    plus: wrap('<path d="M8 3.5v9M3.5 8h9"/>'),
    fit: wrap('<path d="M6.5 2.5h-4v4M9.5 13.5h4v-4M2.5 13.5h4v-4M13.5 2.5h-4v4"/>'),
  }
})()

const frame = $('frame')
const stage = $('stage')
const hitLayer = $('hit-layer')
const boardRow = $('board-row')
const stageCol = $('stage-col')
const mainSurface = { frame, stage, hitLayer, scale: 1, size: { w: 300, h: 250 }, kind: 'main' }
let editSurface = mainSurface
const previewSurfaces = new Map()
const adPathInput = $('ad-path')
const bpBadge = $('bp-badge')
const selEmpty = $('sel-empty')
const selPanel = $('sel-panel')
const selTag = $('sel-tag')
const exportOut = $('export-out')
const saveStatus = $('save-status')
const qualityBadge = $('quality-badge')
const qualityLabel = $('quality-label')
const modeLabel = $('mode-label')
if (modeLabel) {
  modeLabel.textContent = WEB_MODE ? 'Web mode · IndexedDB' : 'Local bridge'
  modeLabel.classList.toggle('web', WEB_MODE)
}

// --- styled confirm dialog (replaces native confirm(), which some embedding
// browsers suppress silently — see delete-el-btn below) --------------------

const modalOverlay = $('modal-overlay')
const modalTitle = $('modal-title')
const modalBody = $('modal-body')
const modalCancel = $('modal-cancel')
const modalConfirm = $('modal-confirm')

function confirmDialog({ title, body, confirmLabel = 'Confirm' }) {
  return new Promise((resolve) => {
    modalTitle.textContent = title
    modalBody.textContent = body
    modalConfirm.textContent = confirmLabel
    modalOverlay.hidden = false
    modalConfirm.focus()

    const close = (result) => {
      modalOverlay.hidden = true
      modalConfirm.removeEventListener('click', onConfirm)
      modalCancel.removeEventListener('click', onCancel)
      modalOverlay.removeEventListener('click', onOverlay)
      document.removeEventListener('keydown', onKey)
      resolve(result)
    }
    const onConfirm = () => close(true)
    const onCancel = () => close(false)
    const onOverlay = (e) => { if (e.target === modalOverlay) close(false) }
    const onKey = (e) => {
      if (e.key === 'Escape') close(false)
      else if (e.key === 'Enter') close(true)
    }
    modalConfirm.addEventListener('click', onConfirm)
    modalCancel.addEventListener('click', onCancel)
    modalOverlay.addEventListener('click', onOverlay)
    document.addEventListener('keydown', onKey)
  })
}

let state = previousSession?.state || emptyState()
let canvas = previousSession?.canvas || { w: 300, h: 250 }   // the size being previewed
let activeTimelineKey = null
let filesBySize = new Map()        // "300x250" -> repo path of that size's HTML
let selectedEl = null
let selectedSelector = null
let hoverBox = null
let selBox = null
let dragging = null
let editingText = false
let lastGeneratedRelSrc = null
let lastQuality = null
const hidden = new Set() // hidden while editing; never saved
let visibleBoards = new Set(previousSession?.visibleBoards || []) // sizeKey()s currently shown as artboards, Photoshop-style
let boardSort = previousSession?.boardSort || 'masonry'
let boardGap = Number.isFinite(previousSession?.boardGap) ? previousSession.boardGap : 12
let clickCycle = { x: -1, y: -1, stack: [], i: -1 } // repeat-click-in-place picks the next layer down, Blender-style

const boardSortField = $('board-sort')
const boardGapField = $('board-gap')
const boardReset = $('board-reset')
if (boardSortField) {
  if (!['masonry', 'declared', 'width', 'height', 'area'].includes(boardSort)) boardSort = 'masonry'
  boardSortField.value = boardSort
  on(boardSortField, 'change', () => {
    boardSort = boardSortField.value
    fitBoardLayout()
  })
}
if (boardGapField) {
  boardGap = Math.max(4, Math.min(48, Number(boardGap) || 12))
  boardGapField.value = String(boardGap)
  on(boardGapField, 'input', () => {
    boardGap = Math.max(4, Math.min(48, Number(boardGapField.value) || 12))
    boardGapField.value = String(boardGap)
    fitBoardLayout()
  })
}
on(boardReset, 'click', () => {
  boardSort = 'masonry'
  boardGap = 12
  if (boardSortField) boardSortField.value = boardSort
  if (boardGapField) boardGapField.value = String(boardGap)
  fitBoardLayout()
})

function cloneData(value) {
  return value == null ? value : JSON.parse(JSON.stringify(value))
}

function setQualityBadge(kind, label, title = label) {
  if (!qualityBadge) return
  qualityBadge.className = 'quality-badge ' + (kind || 'pending')
  qualityBadge.title = title
  if (qualityLabel) qualityLabel.textContent = label
}

function invalidateQuality() {
  lastQuality = null
  setQualityBadge('pending', 'QC pending', 'Quality check runs on every saved/exported creative')
}

function qualityIssueLabel(issue) {
  const size = issue.width && issue.height ? issue.width + '×' + issue.height : 'size'
  if (issue.type === 'text-overlap') {
    const timing = issue.phase === 'motion' && issue.firstSeenAtMs != null
      ? ' during motion at ' + (issue.firstSeenAtMs / 1000).toFixed(2) + 's'
      : issue.phase ? ' (' + issue.phase + ')' : ''
    const resolution = issue.preflight?.resolution === 'auto-relocate'
      ? ' — relocation suggested'
      : issue.preflight?.resolution === 'layout-required' ? ' — new layout required' : ''
    return size + ': text overlap' + timing + resolution
  }
  if (issue.type === 'preflight-overlap') {
    const window = issue.timeWindow
      ? ' ' + (issue.timeWindow.startMs / 1000).toFixed(2) + '–' + (issue.timeWindow.endMs / 1000).toFixed(2) + 's'
      : ''
    const action = issue.resolution === 'auto-relocate' ? ' — relocation suggested' : ' — new layout required'
    return size + ': stable layout overlap' + window + action
  }
  if (issue.type === 'preflight-text-gap') {
    const gap = issue.gap != null ? ' (' + Number(issue.gap).toFixed(1) + 'px gap)' : ''
    const action = issue.resolution === 'auto-relocate' ? ' — relocation suggested' : ' — new layout required'
    return size + ': text layers too close' + gap + action
  }
  if (issue.type === 'preflight-frame-margin') {
    const sides = (issue.sides || []).join(', ')
    const action = issue.resolution === 'auto-relocate' ? ' — relocation suggested' : ' — new layout required'
    return size + ': text too close to frame' + (sides ? ' (' + sides + ')' : '') + action
  }
  if (issue.type === 'text-too-close') {
    return size + ': text layers are ' + Number(issue.gap || 0).toFixed(1) + 'px apart (min ' + (issue.minimum ?? 4) + 'px)'
  }
  if (issue.type === 'text-frame-margin') {
    return size + ': text needs ' + (issue.minimum ?? 5) + 'px frame margin (' + (issue.sides || []).join(', ') + ')'
  }
  if (issue.type === 'text-cropped') return size + ': text cropped (' + (issue.sides || []).join(', ') + ')'
  if (issue.type === 'text-too-small') {
    if (issue.lineHeight != null) return size + ': line box too small (' + Number(issue.lineHeight).toFixed(1) + 'px; min ' + (issue.minimumLineHeight ?? 8) + 'px)'
    return size + ': text too small (' + Number(issue.fontSize).toFixed(1) + 'px; min ' + (issue.minimum ?? 10) + 'px)'
  }
  if (issue.type === 'stop-frame-missing-text') return size + ': missing text on final stop frame'
  return size + ': ' + (issue.message || issue.type)
}

function qualityStatusMessage(result) {
  if (!result) return 'Quality check unavailable.'
  const summary = result.summary || {}
  if (result.pass) {
    const sampling = (summary.sampledBoundaryCount || 0) + ' entrance boundaries + ' + (summary.sampledRandomCount || 0) + ' random paused states'
    return 'Quality passed — ' + (summary.sizeCount || 0) + ' sizes checked; ' + sampling + ', transition overlays ignored while moving, and text spacing/safe margins are clear.'
  }
  const details = (result.issues || []).slice(0, 3).map(qualityIssueLabel)
  return 'Quality failed — ' + (details.join('; ') || 'review the creative') + ((result.issues || []).length > 3 ? '…' : '')
}

async function runQualityCheck({ quiet = false } = {}) {
  if (WEB_MODE) {
    setQualityBadge('pending', 'QC bridge needed', 'Run the local bridge to validate every declared size and the final stop frame')
    if (!quiet) {
      saveStatus.textContent = 'Quality check needs the local Node bridge so every size and the final stop frame can be rendered.'
      saveStatus.className = 'bad'
    }
    return null
  }
  if (!quiet) {
    saveStatus.textContent = 'Checking every size: text size, collisions, cropping, and final stop frame…'
    saveStatus.className = ''
  }
  try {
    const res = await fetch('/api/validate?dir=' + encodeURIComponent(adDir()))
    const json = await res.json()
    if (!json.ok) throw new Error(json.error || 'quality check failed')
    lastQuality = json
    setQualityBadge(
      json.pass ? 'ok' : 'bad',
      json.pass ? 'QC passed' : 'QC issues',
      qualityStatusMessage(json),
    )
    if (!quiet) {
      saveStatus.textContent = qualityStatusMessage(json)
      saveStatus.className = json.pass ? 'ok' : 'bad'
    }
    return json
  } catch (err) {
    lastQuality = null
    setQualityBadge('bad', 'QC error', 'Quality check failed: ' + err.message)
    if (!quiet) {
      saveStatus.textContent = 'Quality check failed: ' + err.message
      saveStatus.className = 'bad'
    }
    return null
  }
}

function ensureTimelineModel() {
  if (!state.timeline) state.timeline = cloneData(emptyState().timeline)
  if (!state.timelineMode) state.timelineMode = 'shared'
  if (!state.timelineBySize) state.timelineBySize = {}
  if (!state.quality) state.quality = cloneData(emptyState().quality)
}

function rememberActiveTimeline() {
  ensureTimelineModel()
  if (state.timelineMode !== 'per-size' || !activeTimelineKey) return
  state.timelineBySize[activeTimelineKey] = cloneData(state.timeline)
}

function selectTimelineForSize(key) {
  ensureTimelineModel()
  activeTimelineKey = key || activeTimelineKey
  if (state.timelineMode !== 'per-size' || !activeTimelineKey) return
  if (state.timelineBySize[activeTimelineKey]) {
    state.timeline = { ...state.timeline, ...cloneData(state.timelineBySize[activeTimelineKey]) }
  } else {
    state.timelineBySize[activeTimelineKey] = cloneData(state.timeline)
  }
}

function sizeKeyFromPath(path) {
  const m = String(path || '').match(/(?:^|\/)(\d{2,4})x(\d{2,4})\.html?$/i)
  return m ? `${m[1]}x${m[2]}` : null
}

function editDoc() {
  return editSurface?.frame?.contentDocument || frame.contentDocument
}

function editStage() {
  return editSurface?.stage || stage
}

function editHitLayer() {
  return editSurface?.hitLayer || hitLayer
}

function allSurfaces() {
  return [mainSurface, ...previewSurfaces.values()]
}

// --- geometry / breakpoints -------------------------------------------------

function breakpointKeyFor(w, h) {
  if (h <= 100) return 'breakpoint1'
  if (w / h <= 3 / 5) return 'breakpoint2'
  return 'default'
}

function currentDims() {
  return { ...canvas }
}

function sizeKey(w, h) {
  return `${w}x${h}`
}

function currentBp() {
  const { w, h } = editSurface?.size || currentDims()
  return breakpointKeyFor(w, h)
}

function currentFormatKey() {
  const { w, h } = editSurface?.size || currentDims()
  return sizeKey(w, h)
}

function fontSizeForSelection(existing) {
  const sized = existing?.fontSizeBySize?.[currentFormatKey()]
  if (sized != null && Number.isFinite(Number(sized))) return Number(sized)
  if (existing?.fontSize != null && Number.isFinite(Number(existing.fontSize))) return Number(existing.fontSize)
  return parseFloat(getComputedStyle(selectedEl).fontSize) || 12
}

function setDims(w, h) {
  canvas = { w, h }
  selectTimelineForSize(sizeKey(w, h))
  const durationField = $('tl-duration')
  if (durationField) {
    durationField.value = state.timeline?.duration || 8000
    lastDuration = timelineDuration()
  }
  editSurface = mainSurface
  mainSurface.size = { w, h }
  for (const el of [stage, frame, hitLayer]) {
    el.style.width = w + 'px'
    el.style.height = h + 'px'
  }
  const bp = breakpointKeyFor(w, h)
  bpBadge.textContent = bp === 'default' ? 'default' : bp === 'breakpoint1' ? 'breakpoint1 · short strip' : 'breakpoint2 · tall'
  bpBadge.className = bp
  renderSizes()
  requestAnimationFrame(() => {
    if (selectedEl && !selectedEl.isConnected) clearSelection()
    syncSelectionOutline()
    renderLayers()
    renderTimeline()
  })
  scheduleRefreshPreviews()
  requestAnimationFrame(fitBoardLayout)
}

// --- multi-preview: every project size, rendered live off the same state ---
// (the CSS overrides system already keys each breakpoint's own disposition
// off @media rules — each mini iframe just needs to be its own size for that
// CSS to pick the right one, so this is a read of state, not a new model)

const mpList = $('mp-list')
const stageLabel = $('stage-label')
let mpTimer = null

function scheduleRefreshPreviews() {
  clearTimeout(mpTimer)
  mpTimer = setTimeout(refreshPreviews, 250)
}

/** Every toggled-on size is a live editing surface. The iframe keeps its
 * authored pixel dimensions; fitBoardLayout() scales only the outer board so
 * the design coordinates and responsive CSS never get rewritten. */
function refreshPreviews() {
  stageLabel.textContent = `${canvas.w}×${canvas.h} — editing`
  if (selectedEl && editSurface.kind === 'preview') clearSelection()
  const doc = frame.contentDocument
  previewSurfaces.clear()
  if (!doc || !doc.documentElement) { mpList.innerHTML = ''; fitBoardLayout(); return }
  // srcdoc iframes have no URL of their own, so relative assets/css/video
  // resolve against about:blank and 404 — give each a <base> back to the
  // ad's own folder so they load exactly like the main canvas does.
  const baseHref = doc.querySelector('#ob-web-base')?.getAttribute('href') || staticPath(dirname(adPathInput.value.trim()) + '/')
  const html = serializedHtml(doc).replace(/<head(\s[^>]*)?>/i, (m) => `${m}<base href="${baseHref}">`)
  mpList.innerHTML = ''
  for (const size of projectSizes()) {
    if (!visibleBoards.has(sizeKey(size.w, size.h))) continue
    if (size.w === canvas.w && size.h === canvas.h) continue // that's #stage, already on screen
    const item = document.createElement('div')
    item.className = 'mp-item'
    const fr = document.createElement('div')
    fr.className = 'mp-frame'
    const boardHtml = applyStateToHtml(html, state, sizeKey(size.w, size.h))
      .replace(/(<meta[^>]*name=["']ad\.size["'][^>]*content=["'])[^"']*(["'])/i, `$1width=${size.w},height=${size.h}$2`)
      .replace(/(html\s*,\s*body\s*\{[^}]*?width:\s*)\d+px([^}]*?height:\s*)\d+px/i, `$1${size.w}px$2${size.h}px`)
    const ifr = document.createElement('iframe')
    ifr.scrolling = 'no'
    ifr.style.width = size.w + 'px'
    ifr.style.height = size.h + 'px'
    ifr.srcdoc = boardHtml
    const mpHit = document.createElement('div')
    mpHit.className = 'mp-hit-layer'
    const surface = { frame: ifr, stage: fr, hitLayer: mpHit, scale: 1, size: { ...size }, kind: 'preview', item }
    previewSurfaces.set(sizeKey(size.w, size.h), surface)
    fr.appendChild(ifr)
    fr.appendChild(mpHit)
    const label = document.createElement('div')
    label.className = 'mp-label'
    label.textContent = `${size.w}×${size.h}`
    label.title = 'Live editable board — select a layer here; the timeline stays shared'
    item.appendChild(fr)
    item.appendChild(label)
    wireSurface(surface)
    ifr.addEventListener('load', () => {
      applyContentOverrides(ifr.contentDocument)
      applyLiveCssToDocument(ifr.contentDocument)
      syncSurfaceAnimations(surface)
      if (autoSplitNarrowFromSurface(surface)) {
        rebuildLive()
        saveStatus.textContent = 'Split long strip copy into two readable scenes; the second scene is the final stop frame.'
        saveStatus.className = 'ok'
        return
      }
      fitBoardLayout()
    })
    mpList.appendChild(item)
  }
  fitBoardLayout()
}

function fitBoardLayout() {
  const wrap = $('stage-wrap')
  if (!wrap || !boardRow) return
  const declaredIndex = new Map(projectSizes().map((size, index) => [sizeKey(size.w, size.h), index]))
  const boards = [{ surface: mainSurface, host: stageCol, size: { ...canvas }, label: stageLabel }, ...[...previewSurfaces.values()].map((surface) => ({ surface, host: surface.item, size: surface.size }))]
    .map((board) => ({ ...board, declaredIndex: declaredIndex.get(sizeKey(board.size.w, board.size.h)) ?? Number.MAX_SAFE_INTEGER }))
  if (!boards.length) return
  const ordered = boardSort === 'masonry' || boardSort === 'declared'
    ? boards
    : boards.slice().sort((a, b) => {
      const av = boardSort === 'width' ? a.size.w : boardSort === 'height' ? a.size.h : a.size.w * a.size.h
      const bv = boardSort === 'width' ? b.size.w : boardSort === 'height' ? b.size.h : b.size.w * b.size.h
      return bv - av || a.declaredIndex - b.declaredIndex
    })
  const gap = Math.max(4, Math.min(48, Number(boardGap) || 12))
  const padding = 14
  const minCell = 180
  const availableW = Math.max(minCell, wrap.clientWidth - padding * 2)
  // Three columns is the useful maximum for a mixed set of ad formats. A
  // width-only calculation put all five boards on one long shelf on wide
  // monitors, which made the tall format fall below the fold and stopped
  // masonry from behaving like masonry.
  const widthCols = Math.max(1, Math.min(boards.length, Math.floor((availableW + gap) / (minCell + gap))))
  const cols = boardSort === 'masonry' ? Math.min(3, widthCols) : widthCols
  const cellW = Math.max(minCell, (availableW - gap * (cols - 1)) / cols)
  const rows = Math.max(1, Math.ceil(boards.length / cols))
  const availableH = Math.max(0, wrap.clientHeight - padding * 2 - gap * (rows - 1))
  const rowH = availableH > 0 ? availableH / rows : Infinity
  const colHeights = Array.from({ length: cols }, () => padding)

  for (const board of ordered) {
    const widthScale = cellW / board.size.w
    // Fit each masonry row to the visible stage height too. This is what
    // keeps all declared formats in view when the timeline is expanded.
    const heightScale = Number.isFinite(rowH) ? rowH / (board.size.h + 26) : 1
    const scale = Math.max(.18, Math.min(1, widthScale, heightScale))
    const visualW = board.size.w * scale
    const visualH = board.size.h * scale
    const labelGap = 7
    const labelH = 13
    const col = colHeights.indexOf(Math.min(...colHeights))
    const x = padding + col * (cellW + gap) + (cellW - visualW) / 2
    const y = colHeights[col]
    const hostH = visualH + labelGap + labelH
    board.surface.scale = scale
    board.host.style.position = 'absolute'
    board.host.style.left = `${x}px`
    board.host.style.top = `${y}px`
    board.host.style.width = `${visualW}px`
    board.host.style.height = `${hostH}px`
    colHeights[col] += hostH + gap
    if (board.surface === mainSurface) {
      stage.style.transformOrigin = 'top left'
      stage.style.transform = `scale(${board.surface.scale})`
      stageCol.style.width = `${visualW}px`
      stageCol.style.height = `${visualH + 26}px`
      stageLabel.style.top = `${visualH + 7}px`
      stageLabel.style.width = `${visualW}px`
    } else {
      const fr = board.surface.stage
      const ifr = board.surface.frame
      fr.style.width = `${visualW}px`
      fr.style.height = `${visualH}px`
      ifr.style.width = `${board.size.w}px`
      ifr.style.height = `${board.size.h}px`
      ifr.style.transform = `scale(${board.surface.scale})`
    }
  }
  const contentHeight = Math.max(...colHeights) - gap + padding
  const contentWidth = padding * 2 + cols * cellW + gap * (cols - 1)
  boardRow.style.width = `${Math.max(wrap.clientWidth, contentWidth)}px`
  boardRow.style.height = `${Math.max(wrap.clientHeight, contentHeight)}px`
  if (selectedEl) requestAnimationFrame(syncSelectionOutline)
}

// --- the resolutions this project ships ------------------------------------

const DEFAULT_SIZES = [[300, 250], [336, 280], [320, 50], [728, 90], [300, 600]]

function projectSizes() {
  if (!state.sizes || !state.sizes.length) {
    // seed from the size files the creative already has, else the usual set
    const fromFiles = [...filesBySize.keys()].map((k) => k.split('x').map(Number))
    state.sizes = (fromFiles.length ? fromFiles : DEFAULT_SIZES).map(([w, h]) => ({ w, h }))
  }
  return state.sizes
}

function renderSizes() {
  const host = $('sizes')
  host.innerHTML = ''
  for (const size of projectSizes()) {
    const key = sizeKey(size.w, size.h)
    const file = filesBySize.get(key)
    const isActive = canvas.w === size.w && canvas.h === size.h
    const inView = visibleBoards.has(key)
    const chip = document.createElement('button')
    chip.className = 'size-chip' + (isActive ? ' active' : '') + (inView ? ' in-view' : '')
    chip.title = (file ? `${key} — its own file (${file.split('/').pop()})` : `${key} — previewed against this creative's breakpoints; no file of its own yet`)
      + ' — click to add/remove its artboard from the preview row below'
    chip.innerHTML = `<span class="dot${file ? '' : ' virtual'}"></span>${size.w}×${size.h}<span class="x" title="Remove this size">×</span>`
    chip.addEventListener('click', (e) => {
      if (e.target.classList.contains('x')) { removeSize(size); visibleBoards.delete(key); refreshPreviews(); return }
      if (visibleBoards.has(key)) {
        visibleBoards.delete(key)
        renderSizes()
        refreshPreviews()
      } else {
        visibleBoards.add(key)
        openSize(size) // also makes it the active edit canvas — calls renderSizes/refreshPreviews itself
      }
    })
    host.appendChild(chip)
  }
  const add = document.createElement('button')
  add.className = 'size-chip add'
  add.textContent = '+'
  add.title = 'Add a resolution to this project'
  add.addEventListener('click', addSize)
  host.appendChild(add)
}

/** Switch to a size: load that size's own file when the creative has one. */
function openSize(size) {
  const file = filesBySize.get(sizeKey(size.w, size.h))
  if (file && file !== adPathInput.value.trim()) {
    pendingDims = { ...size }
    pendingState = JSON.parse(JSON.stringify(state))
    adPathInput.value = file
    load(file)
    return
  }
  setDims(size.w, size.h)
}

async function addSize() {
  const answer = prompt('Add a resolution (width×height):', '250x250')
  if (!answer) return
  const m = answer.match(/(\d{2,4})\s*[x×,\s]\s*(\d{2,4})/)
  if (!m) { saveStatus.textContent = 'Could not read that size — try 300x250.'; saveStatus.className = 'bad'; return }
  const size = { w: Number(m[1]), h: Number(m[2]) }
  const key = sizeKey(size.w, size.h)
  if (!projectSizes().some((s) => sizeKey(s.w, s.h) === key)) state.sizes.push(size)
  setDims(size.w, size.h)
  if (!filesBySize.has(key)) {
    const ok = await confirmDialog({
      title: 'Create size file?',
      body: `Create ${key}.html in this creative from the current design?`,
      confirmLabel: 'Create',
    })
    if (ok) await createSizeFile(size)
  }
}

function removeSize(size) {
  const key = sizeKey(size.w, size.h)
  state.sizes = projectSizes().filter((s) => sizeKey(s.w, s.h) !== key)
  if (!state.sizes.length) state.sizes = [{ w: size.w, h: size.h }]
  renderSizes()
  saveStatus.textContent = filesBySize.has(key)
    ? `${key} removed from the size list — ${key}.html is still on disk, delete it yourself if you meant to drop it.`
    : `${key} removed from the size list.`
  saveStatus.className = ''
}

/** Write a new size file next to the current one, same markup, new ad.size. */
async function createSizeFile(size) {
  const doc = frame.contentDocument
  if (!doc) return
  const key = sizeKey(size.w, size.h)
  let html = serializedHtml(doc, key)
  html = html
    .replace(/(<meta[^>]*name=["']ad\.size["'][^>]*content=["'])[^"']*(["'])/i, `$1width=${size.w},height=${size.h}$2`)
    .replace(/(html\s*,\s*body\s*\{[^}]*?width:\s*)\d+px([^}]*?height:\s*)\d+px/i, `$1${size.w}px$2${size.h}px`)
  const target = adDir() + '/' + key + '.html'
  const res = await postSave(target, html)
  if (!res.ok) {
    saveStatus.textContent = 'Could not create ' + target + ': ' + res.error
    saveStatus.className = 'bad'
    return
  }
  filesBySize.set(key, target)
  adPathInput.value = target
  pendingDims = { ...size }
  load(target)
  saveStatus.textContent = 'Created ' + target
  saveStatus.className = 'ok'
  refreshBudget()
}

let pendingDims = null
let pendingState = null

// --- element identity -------------------------------------------------------

function sceneOf(doc) {
  const source = doc || editDoc()
  return source?.querySelector('.scene') || source?.body
}

/**
 * A selector that points at exactly one element. A bare `.blob` would style
 * both blobs and a `h1 em` would style an element the ad never positions, which
 * is why selection is path-based rather than class-based.
 */
function selectorFor(el) {
  const doc = el?.ownerDocument || editDoc()
  const scene = sceneOf(doc)
  const parts = []
  let node = el
  while (node && node !== scene && node.parentElement) {
    const idx = Array.prototype.indexOf.call(node.parentElement.children, node) + 1
    const cls = node.classList[0]
    parts.unshift(`${node.tagName.toLowerCase()}${cls ? '.' + CSS.escape(cls) : ''}:nth-child(${idx})`)
    node = node.parentElement
  }
  return '.scene > ' + parts.join(' > ')
}

const PART_CLASS = 'ob-part'

/** The split pieces of a text layer, in document order. */
function partsOf(el) {
  return el ? [...el.querySelectorAll('.' + PART_CLASS)] : []
}

function visibleTextFor(el) {
  return (el?.textContent || '').replace(/\s+/g, ' ').trim()
}

function measuredTextRect(el) {
  if (!el) return null
  const range = el.ownerDocument.createRange()
  range.selectNodeContents(el)
  const rects = [...range.getClientRects()].filter((rect) => rect.width > 0.5 && rect.height > 0.5)
  range.detach()
  if (!rects.length) return null
  return rects.reduce((out, rect) => ({
    left: Math.min(out.left, rect.left),
    top: Math.min(out.top, rect.top),
    right: Math.max(out.right, rect.right),
    bottom: Math.max(out.bottom, rect.bottom),
  }), { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity })
}

function timingForSize(key) {
  const base = state.timeline || emptyState().timeline
  return state.timelineMode === 'per-size'
    ? { ...base, ...(state.timelineBySize?.[key] || {}) }
    : base
}

/**
 * On short horizontal formats, a long plain-text layer is more useful as two
 * readable beats than as one tiny line. The first beat exits at the handoff;
 * the second beat deliberately has no exit and is marked as the final stop
 * copy. Rich layers are left alone so their inline art direction is not lost.
 */
function splitNarrowTextLayer(selector, text, size) {
  if (state.quality?.autoSplitNarrow === false) return false
  const sourceDoc = frame.contentDocument
  const sourceEl = sourceDoc?.querySelector(selector)
  if (!sourceEl || partsOf(sourceEl).length || sourceEl.querySelector('*')) return false
  const [firstCopy, secondCopy] = splitCopy(text)
  if (!firstCopy || !secondCopy) return false

  const doc = sourceEl.ownerDocument
  const makePart = (copy, index, stop) => {
    const part = doc.createElement('span')
    part.className = PART_CLASS + ' ob-auto-scene-copy'
    part.dataset.obScene = String(index)
    part.dataset.obStopFrame = stop ? 'true' : 'false'
    part.style.display = 'inline'
    part.textContent = copy
    return part
  }
  const first = makePart(firstCopy, 1, false)
  const second = makePart(secondCopy, 2, true)
  sourceEl.replaceChildren(first, doc.createTextNode(' '), second)

  const parentSelector = selectorFor(sourceEl)
  state.text[parentSelector] = sourceEl.innerHTML
  const key = sizeKey(size.w, size.h)
  const total = Math.max(2400, Number(timingForSize(key).duration) || 8000)
  const handoff = Math.max(1200, Math.min(total - 900, Math.round(total * 0.55)))
  const firstSelector = selectorFor(first)
  const secondSelector = selectorFor(second)
  const firstEntry = entryFor(firstSelector, true, 'breakpoint1')
  const secondEntry = entryFor(secondSelector, true, 'breakpoint1')
  Object.assign(firstEntry, { display: 'block', startMs: 0, endMs: handoff })
  Object.assign(secondEntry, { display: 'block', startMs: handoff })
  delete firstEntry.in
  delete firstEntry.out
  delete secondEntry.in
  delete secondEntry.out
  if (!state.quality) state.quality = cloneData(emptyState().quality)
  state.quality.autoSplits = [...(state.quality.autoSplits || []).filter((item) => item.selector !== parentSelector), {
    selector: parentSelector,
    size: key,
    handoffMs: handoff,
  }]
  return true
}

function autoSplitNarrowFromSurface(surface) {
  if (!surface || !isNarrowHorizontalSize(surface.size) || state.quality?.autoSplitNarrow === false) return false
  const doc = surface.frame?.contentDocument
  const scene = sceneOf(doc)
  if (!scene) return false
  const viewport = { width: surface.size.w, height: surface.size.h }
  const candidates = [...scene.children].filter((el) => {
    if (!isTextEditable(el) || partsOf(el).length || el.querySelector('*')) return false
    if (getComputedStyle(el).display === 'none') return false
    const text = visibleTextFor(el)
    const words = text.split(/\s+/).filter(Boolean)
    if (words.length < 4 || text.length < 24) return false
    const layerBox = el.getBoundingClientRect()
    const contentBox = measuredTextRect(el)
    const fontSize = parseFloat(getComputedStyle(el).fontSize) || 0
    const overflows = contentBox && (contentBox.right > Math.min(layerBox.right, viewport.width) + 1
      || contentBox.bottom > viewport.height + 1
      || el.scrollWidth > el.clientWidth + 1
      || el.scrollHeight > el.clientHeight + 1)
    // The length threshold catches nowrap copy that has not overflowed yet in
    // a preview because the source template gave it an overly generous box.
    const narrowCapacity = viewport.width < 500 ? 24 : 48
    return Boolean(overflows || text.length > narrowCapacity || fontSize < MIN_TEXT_FONT_SIZE_PX)
  })
  let changed = false
  for (const el of candidates) changed = splitNarrowTextLayer(selectorFor(el), visibleTextFor(el), viewport) || changed
  return changed
}

function isPart(el) {
  return !!el && el.classList && el.classList.contains(PART_CLASS)
}

function labelFor(el) {
  if (isPart(el)) {
    const text = (el.textContent || '').trim()
    return '“' + (text.length > 14 ? text.slice(0, 13) + '…' : text || 'part') + '”'
  }
  const cls = el.classList[0]
  const base = cls ? '.' + cls : el.tagName.toLowerCase()
  const siblings = el.parentElement ? [...el.parentElement.children].filter((c) => c.classList[0] === cls) : []
  if (cls && siblings.length > 1) return `${base} #${siblings.indexOf(el) + 1}`
  return base
}

function isEditable(el, doc) {
  if (!el) return false
  if (el === doc.documentElement || el === doc.body) return false
  if (el.id === 'ad') return false
  if (el.classList && el.classList.contains('scene')) return false
  return true
}

function isTextEditable(el) {
  if (!el) return false
  if (el.tagName === 'IMG' || el.tagName === 'SVG') return false
  if (el.querySelector && el.querySelector('img, svg')) return false
  return el.textContent.trim().length > 0 || el.classList.contains('ob-text')
}

/**
 * A one-glance badge for what a layer actually is — read off the live element,
 * so it says image/text/gradient rather than repeating the z-index the row
 * order already shows.
 */
function typeIconFor(el) {
  if (isPart(el)) return { icon: ICONS.text, title: 'text piece' }
  const tag = el.tagName.toLowerCase()
  if (tag === 'img') return { icon: ICONS.image, title: 'image' }
  if (tag === 'svg' || el.querySelector?.('svg')) return { icon: ICONS.vector, title: 'vector' }
  if (tag === 'video') return { icon: ICONS.video, title: 'video' }
  if (tag === 'a' || tag === 'button' || /(^|\s)(cta|btn|button)/.test(el.className || '')) {
    return { icon: ICONS.button, title: 'button' }
  }
  const cs = getComputedStyle(el)
  const bgImg = cs.backgroundImage || 'none'
  if (bgImg !== 'none') {
    if (/gradient/.test(bgImg)) return { icon: ICONS.gradient, title: 'gradient' }
    return { icon: ICONS.image, title: 'background image' }
  }
  if (isTextEditable(el)) return { icon: ICONS.text, title: 'text' }
  const bg = cs.backgroundColor || ''
  if (bg && bg !== 'transparent' && !/rgba\(0, 0, 0, 0\)/.test(bg)) return { icon: ICONS.fill, title: 'fill' }
  return { icon: ICONS.group, title: 'group' }
}

/** The layer a click means: the scene-level group, unless Alt asks to drill in. */
function layerFor(el, deep) {
  const doc = el?.ownerDocument || editDoc()
  const scene = sceneOf(doc)
  if (deep) return el
  // a split piece behaves like a group member: the first click takes the whole
  // text layer, a click inside the layer you already have takes the piece
  const part = el && el.closest ? el.closest('.' + PART_CLASS) : null
  if (part && selectedEl && (selectedEl === part || selectedEl.contains(part) || part.contains(selectedEl))) return part
  let node = el
  while (node && node.parentElement && node.parentElement !== scene) node = node.parentElement
  return node && node.parentElement === scene ? node : el
}

function dirname(p) {
  const i = p.lastIndexOf('/')
  return i <= 0 ? '/' : p.slice(0, i)
}

function joinPath(dir, rel) {
  if (/^https?:\/\//.test(rel) || rel.startsWith('/')) return rel
  const out = []
  for (const part of (dir + '/' + rel).split('/')) {
    if (part === '..') out.pop()
    else if (part && part !== '.') out.push(part)
  }
  return '/' + out.join('/')
}

function relativeTo(dir, absPath) {
  return absPath.startsWith(dir + '/') ? absPath.slice(dir.length + 1) : absPath
}

function staticPath(path) {
  return appUrl(path)
}

async function readAppText(path) {
  if (WEB_MODE) {
    const stored = await getWebFile(path)
    if (stored !== null) return stored.content
  }
  const response = await fetch(staticPath(path))
  if (!response.ok) throw new Error(`Could not load ${path} (${response.status})`)
  return response.text()
}

async function copyTemplateToWeb(tpl, name) {
  const safeName = String(name || '').trim().toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '')
  if (!safeName) throw new Error('an ad name is required')
  if (!/^[a-z0-9-]+$/.test(safeName)) throw new Error('bad ad name')
  const dir = '/ads/' + safeName
  if ((await listWebFiles(dir)).length) throw new Error(`${dir} already exists — pick another name`)
  for (const relative of tpl.files || []) {
    const source = `/templates/${tpl.name}/${relative}`
    const response = await fetch(staticPath(source))
    if (!response.ok) throw new Error(`Could not copy ${source}`)
    const buffer = await response.arrayBuffer()
    const isText = /\.(html?|css|mjs|js|json|txt|csv)$/i.test(relative)
    const rawContent = isText
      ? new TextDecoder().decode(buffer)
      : bufferToDataUrl(buffer, response.headers.get('content-type') || 'application/octet-stream')
    const content = isText && /\.html?$/i.test(relative)
      ? applyStateToHtml(rawContent, readStateFromHtml(rawContent) || emptyState(), relative.replace(/\.html?$/i, ''))
      : rawContent
    await putWebFile(`${dir}/${relative}`, content, { bytes: buffer.byteLength })
  }
  await putWebProject(dir, { sourceBase: `/templates/${tpl.name}/`, template: tpl.name, label: tpl.label })
  return { dir, entry: `${dir}/${tpl.sizes.slice().sort()[0]}.html` }
}

function round(n) {
  return Math.round(n * 100) / 100
}

// --- live style -------------------------------------------------------------

function ensureLiveStyleTag(doc) {
  let tag = doc.getElementById('editor-live')
  if (!tag) {
    tag = doc.createElement('style')
    tag.id = 'editor-live'
    doc.head.appendChild(tag)
  }
  return tag
}

function hiddenCss() {
  return [...hidden].map((sel) => `${sel} { visibility: hidden !important; }\n`).join('')
}

function applyLiveCssToDocument(doc, timelineKey = activeTimelineKey) {
  if (!doc) return
  ensureLiveStyleTag(doc).textContent = buildCssBlock(stateForSize(state, timelineKey)) + hiddenCss()
}

function syncSurfaceAnimations(surface) {
  const doc = surface?.frame?.contentDocument
  if (!doc?.getAnimations) return
  for (const anim of doc.getAnimations()) {
    try { anim.currentTime = cursor; if (playing) anim.play(); else anim.pause() } catch {}
  }
}

function syncMarkupToSurfaces(sourceDoc = editDoc()) {
  const sourceScene = sceneOf(sourceDoc)
  if (!sourceScene) return
  for (const surface of allSurfaces()) {
    const doc = surface.frame.contentDocument
    const scene = sceneOf(doc)
    if (scene && scene !== sourceScene && scene.innerHTML !== sourceScene.innerHTML) scene.innerHTML = sourceScene.innerHTML
  }
}

/** Just the iframe's live stylesheet + the CSS textarea — cheap, and safe to
 *  call on every pointermove of a drag since it never touches #tl-tracks. */
function updateLiveCss() {
  const css = buildCssBlock(state)
  for (const surface of allSurfaces()) {
    applyContentOverrides(surface.frame.contentDocument)
    applyLiveCssToDocument(surface.frame.contentDocument, sizeKey(surface.size.w, surface.size.h))
  }
  exportOut.value = css || '/* no overrides yet — move a layer or give it an animation */'
}

function rebuildLive() {
  invalidateQuality()
  syncMarkupToSurfaces()
  updateLiveCss()
  renderLayers()
  renderTimeline()
  // Rewriting the stylesheet restarts every animation from zero in real time;
  // put every board back where the shared playhead says it should be.
  syncTransport()
}

function syncTransport() {
  for (const surface of allSurfaces()) syncSurfaceAnimations(surface)
}

function entryFor(selector, create = false, bp = currentBp()) {
  const bucket = state.overrides[bp]
  if (!bucket[selector] && create) bucket[selector] = {}
  return bucket[selector]
}

// --- selection overlay ------------------------------------------------------

/**
 * Read only a layer's authored translation for the selection overlay. The
 * editor deliberately ignores motion transforms, otherwise a slide/pop
 * animation makes the handles jump or grow while the preview is playing. A
 * static transform used for layout (for example `translateY(-50%)` on a
 * vertically centred logo or CTA) still belongs in the box, though.
 */
function staticTransformOffset(el) {
  const transform = getComputedStyle(el).transform
  if (!transform || transform === 'none') return { x: 0, y: 0 }

  const animations = el.getAnimations?.() || []
  const hasMotionTransform = animations.some((animation) => {
    const frames = animation.effect?.getKeyframes?.() || []
    return frames.some((frame) => frame.transform != null && frame.transform !== 'none')
  })
  if (hasMotionTransform) return { x: 0, y: 0 }

  const match = transform.match(/^matrix\(([^)]+)\)$/)
  if (!match) return { x: 0, y: 0 }
  const values = match[1].split(',').map(Number)
  if (values.length !== 6 || values.some((value) => !Number.isFinite(value))) return { x: 0, y: 0 }
  const [a, b, c, d, x, y] = values
  // Rotations/scales are handled by the editor's own transform box. Only an
  // identity matrix with translation is safe to add without changing its
  // width/height semantics.
  if (Math.abs(a - 1) > .001 || Math.abs(d - 1) > .001 || Math.abs(b) > .001 || Math.abs(c) > .001) {
    return { x: 0, y: 0 }
  }
  return { x, y }
}

/**
 * The element's *layout* box — offset-based, so a rotation or a mid-flight
 * animation transform doesn't inflate it the way getBoundingClientRect would.
 * Static layout translations are included so the box follows the visible
 * artwork rather than the untransformed offset box.
 * Returned in both stage pixels (for the overlay) and percent of the scene
 * (the unit every override is written in).
 */
function boxFor(el) {
  const doc = el?.ownerDocument || editDoc()
  const scene = sceneOf(doc)
  const sceneRect = scene.getBoundingClientRect()
  let x = 0
  let y = 0
  for (let n = el; n && n !== scene; n = n.offsetParent) {
    x += n.offsetLeft
    y += n.offsetTop
  }
  const w = el.offsetWidth || el.getBoundingClientRect().width
  const h = el.offsetHeight || el.getBoundingClientRect().height
  // sceneRect is in the iframe's viewport, stage/frame rects in this document's;
  // the iframe fills the stage, so one offset converts between them.
  const hostStage = editStage()
  const hostFrame = editSurface?.frame || frame
  const stageRect = hostStage.getBoundingClientRect()
  const frameRect = hostFrame.getBoundingClientRect()
  const frameScale = hostFrame.offsetWidth ? frameRect.width / hostFrame.offsetWidth : (editSurface?.scale || 1)
  const visualScale = Number.isFinite(frameScale) && frameScale > 0 ? frameScale : 1
  const parentScale = editSurface === mainSurface
    ? (hostStage.offsetWidth ? stageRect.width / hostStage.offsetWidth : visualScale)
    : 1
  const scale = Math.max(.0001, visualScale / parentScale)
  const sceneLeft = (frameRect.left - stageRect.left) / parentScale + sceneRect.left * scale
  const sceneTop = (frameRect.top - stageRect.top) / parentScale + sceneRect.top * scale
  const leftPx = sceneLeft + x * scale
  const topPx = sceneTop + y * scale
  const widthPx = w * scale
  const heightPx = h * scale
  const transformOffset = staticTransformOffset(el)
  const layoutLeftPx = leftPx
  const layoutTopPx = topPx
  const visualLeftPx = leftPx + transformOffset.x * scale
  const visualTopPx = topPx + transformOffset.y * scale
  return {
    leftPx: visualLeftPx,
    topPx: visualTopPx,
    widthPx,
    heightPx,
    layoutLeftPx,
    layoutTopPx,
    visualLeftPx: (frameRect.left - stageRect.left) + (sceneRect.left + x + transformOffset.x) * visualScale,
    visualTopPx: (frameRect.top - stageRect.top) + (sceneRect.top + y + transformOffset.y) * visualScale,
    visualWidthPx: w * visualScale,
    visualHeightPx: h * visualScale,
    leftPct: (x / sceneRect.width) * 100,
    topPct: (y / sceneRect.height) * 100,
    widthPct: (w / sceneRect.width) * 100,
    heightPct: (h / sceneRect.height) * 100,
    sceneRect,
    scale,
    pointerScale: parentScale * scale,
    parentScale,
  }
}

const HANDLES = [
  ['nw', -1, -1], ['n', 0, -1], ['ne', 1, -1],
  ['w', -1, 0], ['e', 1, 0],
  ['sw', -1, 1], ['s', 0, 1], ['se', 1, 1],
]

function rotationOf(el) {
  return entryFor(selectorFor(el))?.rotate || 0
}

function placeBox(box, b, className, label, rotate = 0) {
  box.style.left = b.leftPx + 'px'
  box.style.top = b.topPx + 'px'
  box.style.width = b.widthPx + 'px'
  box.style.height = b.heightPx + 'px'
  box.style.transform = rotate ? `rotate(${rotate}deg)` : ''
  box.className = className
  if (label !== undefined) {
    box.innerHTML = `<span class="tag">${label}</span>`
      + '<i class="rot-arm"></i><i class="handle rot" data-h="rot" title="Drag to rotate (Shift snaps to 15°)"></i>'
      + HANDLES.map(([name]) => `<i class="handle h-${name}" data-h="${name}"></i>`).join('')
    box.querySelectorAll('.handle').forEach((h) => {
      h.addEventListener('pointerdown', (e) => startTransform(e, h.dataset.h))
    })
  }
}

function syncSelectionOutline() {
  if (!selectedEl || !selectedEl.isConnected || !selBox) return
  if (selBox.parentElement !== editStage()) editStage().appendChild(selBox)
  const b = boxFor(selectedEl)
  const rot = rotationOf(selectedEl)
  selBox.style.left = b.leftPx + 'px'
  selBox.style.top = b.topPx + 'px'
  selBox.style.width = b.widthPx + 'px'
  selBox.style.height = b.heightPx + 'px'
  selBox.style.transform = rot ? `rotate(${rot}deg)` : ''
}

// --- transform box: resize handles + rotate knob ----------------------------

function startTransform(e, handle) {
  e.preventDefault()
  e.stopPropagation()
  if (!selectedEl) return
  const el = selectedEl
  const selector = selectedSelector
  const bp = currentBp()
  const entry = entryFor(selector, true, bp)
  if (getComputedStyle(el).position === 'static') entry.absolute = true

  const b = boxFor(el)
  const scene = b.sceneRect
  const rot = (entry.rotate || 0) * Math.PI / 180
  // Work in authored iframe pixels even when the board is visually fitted.
  // Pointer deltas are converted back through the board scale, so fitting the
  // workspace never changes the position written into the creative.
  const stageRect = editStage().getBoundingClientRect()
  const frameRect = editSurface.frame.getBoundingClientRect()
  const scale = b.scale || 1
  const pointerScale = b.pointerScale || scale
  const parentScale = b.parentScale || 1
  const sceneLeft = (frameRect.left - stageRect.left) / parentScale + b.sceneRect.left * scale
  const sceneTop = (frameRect.top - stageRect.top) / parentScale + b.sceneRect.top * scale
  const x0 = (b.layoutLeftPx - sceneLeft) / scale
  const y0 = (b.layoutTopPx - sceneTop) / scale
  const w0 = b.widthPx / scale
  const h0 = b.heightPx / scale
  const cx = x0 + w0 / 2
  const cy = y0 + h0 / 2
  const visualCx = b.visualLeftPx + b.visualWidthPx / 2
  const visualCy = b.visualTopPx + b.visualHeightPx / 2

  if (handle === 'rot') {
    const start = Math.atan2(e.clientY - (stageRect.top + visualCy), e.clientX - (stageRect.left + visualCx))
    const rot0 = entry.rotate || 0
    const move = (ev) => {
      const now = Math.atan2(ev.clientY - (stageRect.top + visualCy), ev.clientX - (stageRect.left + visualCx))
      let deg = rot0 + (now - start) * 180 / Math.PI
      if (ev.shiftKey) deg = Math.round(deg / 15) * 15
      entry.rotate = Math.round(deg * 10) / 10
      $('p-rotate').value = entry.rotate
      rebuildLive()
      syncSelectionOutline()
    }
    trackPointer(e, move)
    return
  }

  const [, sx, sy] = HANDLES.find(([name]) => name === handle)
  const cos = Math.cos(rot)
  const sin = Math.sin(rot)
  // text and rounded shapes (buttons, badges) scale their font-size / corner
  // radius along with the box, instead of just reflowing inside a bigger
  // rectangle at a fixed size
  const hasText = el.tagName !== 'IMG' && el.textContent.trim().length > 0
  const fontSize0 = hasText ? parseFloat(getComputedStyle(el).fontSize) || 0 : 0
  const radius0 = parseFloat(getComputedStyle(el).borderRadius) || 0
  // the corner opposite the grabbed handle stays put
  const anchor = {
    x: cx + (-sx * w0 / 2) * cos - (-sy * h0 / 2) * sin,
    y: cy + (-sx * w0 / 2) * sin + (-sy * h0 / 2) * cos,
  }
  const startX = e.clientX
  const startY = e.clientY
  const ratio = h0 ? w0 / h0 : 1

  const move = (ev) => {
    const dx = (ev.clientX - startX) / pointerScale
    const dy = (ev.clientY - startY) / pointerScale
    // express the drag in the element's own rotated frame
    const lx = dx * cos + dy * sin
    const ly = -dx * sin + dy * cos
    let w = Math.max(4, w0 + sx * lx)
    let h = Math.max(4, h0 + sy * ly)
    if (ev.shiftKey && sx && sy) {
      if (w / h > ratio) h = w / ratio; else w = h * ratio
    }
    const newCx = anchor.x - ((-sx * w / 2) * cos - (-sy * h / 2) * sin)
    const newCy = anchor.y - ((-sx * w / 2) * sin + (-sy * h / 2) * cos)
    entry.width = (w / scene.width) * 100
    entry.height = (h / scene.height) * 100
    entry.left = ((newCx - w / 2) / scene.width) * 100
    entry.top = ((newCy - h / 2) / scene.height) * 100
    const sizeScale = Math.sqrt((w * h) / (w0 * h0))
    if (fontSize0) entry.fontSize = fontSize0 * sizeScale
    if (radius0) entry.radius = radius0 * sizeScale
    $('p-left').value = round(entry.left)
    $('p-top').value = round(entry.top)
    $('p-width').value = round(entry.width)
    $('p-height').value = round(entry.height)
    rebuildLive()
    syncSelectionOutline()
  }
  trackPointer(e, move)
}

/**
 * Follow one pointer until it is released. Pointer capture keeps the drag
 * attached to the handle even when the cursor runs off it, and guarantees the
 * listeners come off again — a stray window mousemove listener would keep
 * rotating the layer long after the drag ended.
 */
function trackPointer(e, move, onEnd, captureTarget) {
  const target = captureTarget || e.currentTarget || e.target
  try { target.setPointerCapture(e.pointerId) } catch {}
  const up = () => {
    target.removeEventListener('pointermove', move)
    target.removeEventListener('pointerup', up)
    target.removeEventListener('pointercancel', up)
    try { target.releasePointerCapture(e.pointerId) } catch {}
    if (onEnd) onEnd()
  }
  target.addEventListener('pointermove', move)
  target.addEventListener('pointerup', up)
  target.addEventListener('pointercancel', up)
}

function clearHover() {
  if (hoverBox) { hoverBox.remove(); hoverBox = null }
}

function clearSelection() {
  selectedEl = null
  selectedSelector = null
  document.querySelectorAll('.mp-item.selected').forEach((item) => item.classList.remove('selected'))
  if (selBox) { selBox.remove(); selBox = null }
  selPanel.style.display = 'none'
  selEmpty.style.display = 'block'
  if ($('font-size-row')) $('font-size-row').style.display = 'none'
  if ($('font-size-hint')) $('font-size-hint').style.display = 'none'
}

function pointInSurface(e, surface = editSurface) {
  const rect = surface.hitLayer.getBoundingClientRect()
  const scale = surface.scale || 1
  return { x: (e.clientX - rect.left) / scale, y: (e.clientY - rect.top) / scale }
}

function elementAt(e, surface = editSurface) {
  const doc = surface.frame.contentDocument
  if (!doc) return null
  const point = pointInSurface(e, surface)
  return doc.elementFromPoint(point.x, point.y)
}

/** Every selectable layer stacked under the click point, front to back —
 *  same idea as Blender's alt-click cycling: elementsFromPoint gives every
 *  element at the pixel in paint order, layerFor collapses each down to its
 *  selectable layer (or its child, with Alt), and consecutive duplicates
 *  collapse to one entry since a group's children all resolve to the group. */
function layersAtPoint(e, deep, surface = editSurface) {
  const doc = surface.frame.contentDocument
  if (!doc) return []
  const point = pointInSurface(e, surface)
  const raw = doc.elementsFromPoint(point.x, point.y)
  const out = []
  for (const hit of raw) {
    const el = layerFor(hit, deep)
    if (!isEditable(el, doc)) continue
    if (out[out.length - 1] !== el) out.push(el)
  }
  return out
}

function wireSurface(surface) {
  const hit = surface.hitLayer
  on(hit, 'mousemove', (e) => {
    editSurface = surface
    const doc = surface.frame.contentDocument
    if (!doc || dragging) return
    const el = layerFor(elementAt(e, surface), e.altKey)
    if (!isEditable(el, doc) || el === selectedEl) { clearHover(); return }
    if (!hoverBox) { hoverBox = document.createElement('div'); editStage().appendChild(hoverBox) }
    if (hoverBox.parentElement !== editStage()) editStage().appendChild(hoverBox)
    placeBox(hoverBox, boxFor(el), 'hover-outline', undefined, rotationOf(el))
  })
  on(hit, 'mouseleave', clearHover)
  on(hit, 'dblclick', (e) => {
    editSurface = surface
    const doc = surface.frame.contentDocument
    const el = layerFor(elementAt(e, surface), true)
    if (!doc || !isEditable(el, doc) || !isTextEditable(el)) return
    startTextEdit(el)
    e.preventDefault()
  })
  on(hit, 'mousedown', (e) => {
    if (editingText) return
    editSurface = surface
    const doc = surface.frame.contentDocument
    if (!doc) return
    const stack = layersAtPoint(e, e.altKey, surface)
    if (!stack.length) return
    // same pixel as last click, same stack under it (nothing moved/changed
    // since) — advance to the next layer down instead of re-picking the top
    const samePoint = surface === clickCycle.surface && Math.abs(e.clientX - clickCycle.x) <= 3 && Math.abs(e.clientY - clickCycle.y) <= 3
    const sameStack = samePoint && stack.length === clickCycle.stack.length && stack.every((el, i) => el === clickCycle.stack[i])
    const i = sameStack ? (clickCycle.i + 1) % stack.length : 0
    clickCycle = { x: e.clientX, y: e.clientY, stack, i, surface }
    const el = stack[i]
    selectElement(el, surface)
    beginDrag(e, el)
  })
  wireAssetDrop(surface)
}

wireSurface(mainSurface)

function startTextEdit(el) {
  selectElement(el)
  editingText = true
  editHitLayer().style.pointerEvents = 'none'
  el.setAttribute('contenteditable', 'true')
  el.focus()
  const range = el.ownerDocument.createRange()
  range.selectNodeContents(el)
  const sel = el.ownerDocument.defaultView.getSelection()
  sel.removeAllRanges()
  sel.addRange(range)
  const blockNav = (ev) => ev.preventDefault()
  el.ownerDocument.addEventListener('click', blockNav, true)
  const commit = () => {
    el.removeAttribute('contenteditable')
    editHitLayer().style.pointerEvents = ''
    editingText = false
    state.text[selectorFor(el)] = el.innerHTML
    el.removeEventListener('blur', commit)
    el.ownerDocument.removeEventListener('click', blockNav, true)
    rebuildLive()
    syncSelectionOutline()
  }
  el.addEventListener('blur', commit)
}

function beginDrag(e, el) {
  const box = boxFor(el)
  const entry = entryFor(selectedSelector, true)
  // A layer laid out in normal flow has to leave it before left/top mean
  // anything — remember its measured box so it doesn't collapse when it does.
  if (getComputedStyle(el).position === 'static') {
    entry.absolute = true
    if (entry.width == null) entry.width = box.widthPct
    if (entry.height == null) entry.height = box.heightPct
  }
  dragging = {
    startClientX: e.clientX,
    startClientY: e.clientY,
    startLeftPct: entry.left ?? box.leftPct,
    startTopPct: entry.top ?? box.topPct,
    sceneWidth: box.sceneRect.width,
    sceneHeight: box.sceneRect.height,
    scale: box.pointerScale || box.scale || 1,
    bp: currentBp(),
    selector: selectedSelector,
  }
  e.preventDefault()
}

on(window, 'mousemove', (e) => {
  if (!dragging) return
  const dxPct = ((e.clientX - dragging.startClientX) / dragging.scale / dragging.sceneWidth) * 100
  const dyPct = ((e.clientY - dragging.startClientY) / dragging.scale / dragging.sceneHeight) * 100
  const entry = entryFor(dragging.selector, true, dragging.bp)
  entry.left = dragging.startLeftPct + dxPct
  entry.top = dragging.startTopPct + dyPct
  $('p-left').value = round(entry.left)
  $('p-top').value = round(entry.top)
  rebuildLive()
  requestAnimationFrame(syncSelectionOutline)
})
on(window, 'mouseup', () => { dragging = null })

/** Layers picked with ctrl/⌘/shift, for Group. Always contains selectedEl. */
let multi = new Set()

function selectElement(el, surface = editSurface) {
  editSurface = surface
  document.querySelectorAll('.mp-item.selected').forEach((item) => item.classList.remove('selected'))
  editSurface.item?.classList.add('selected')
  selectedEl = el
  selectedSelector = selectorFor(el)
  if (!multi.has(el)) multi = new Set([el])
  clearHover()
  if (!selBox) selBox = document.createElement('div')
  editStage().appendChild(selBox)
  placeBox(selBox, boxFor(el), 'sel-outline', labelFor(el), rotationOf(el))
  selEmpty.style.display = 'none'
  selPanel.style.display = 'block'
  selTag.textContent = labelFor(el)
  selTag.title = selectedSelector
  const scene = sceneOf()
  $('sel-parent').style.display = el.parentElement && el.parentElement !== scene ? 'inline-block' : 'none'
  const groupable = [...multi].filter((m) => m.parentElement === scene && !isPart(m))
  $('group-btn').style.display = groupable.length > 1 ? 'inline-block' : 'none'
  $('group-btn').textContent = `Group ${groupable.length}`
  const kids = [...el.children].filter((c) => isEditable(c, editDoc()))
  $('ungroup-btn').style.display = el.parentElement === scene && kids.length ? 'inline-block' : 'none'
  renderChildren(el)
  loadFieldsForSelection()
  const isImg = el.tagName === 'IMG'
  $('img-section').style.display = isImg ? 'block' : 'none'
  if (isImg) $('img-src').value = state.images[selectedSelector] || el.getAttribute('src') || ''
  $('gen-use-btn').disabled = !(isImg && lastGeneratedRelSrc)
  const parts = partsOf(el)
  $('text-section').style.display = !isImg && !isPart(el) && (isTextEditable(el) || parts.length) ? 'block' : 'none'
  $('unsplit-btn').style.display = parts.length ? 'inline-block' : 'none'
  renderLayers()
  renderTimeline()
}

on($('sel-parent'), 'click', () => {
  if (selectedEl?.parentElement) selectElement(selectedEl.parentElement)
})

function renderChildren(el) {
  const host = $('sel-children')
  const kids = [...el.children].filter((c) => isEditable(c, editDoc()))
  host.innerHTML = ''
  if (!kids.length) { host.style.display = 'none'; return }
  host.style.display = 'flex'
  for (const kid of kids) {
    const btn = document.createElement('button')
    btn.className = 'btn small'
    btn.textContent = labelFor(kid)
    btn.addEventListener('click', () => selectElement(kid))
    host.appendChild(btn)
  }
}

// --- splitting text into layers ---------------------------------------------
//
// "Reveal the headline word by word" needs one animatable box per word, so the
// split wraps each line or word in a `.ob-part` span. The wrappers live in the
// HTML (they are part of the design, not of the editor's state), each one gets
// its own selector, its own timeline track and its own animation.

function splitWords(el) {
  const doc = el.ownerDocument
  const texts = []
  const walker = doc.createTreeWalker(el, NodeFilter.SHOW_TEXT)
  while (walker.nextNode()) texts.push(walker.currentNode)
  for (const node of texts) {
    if (!node.nodeValue.trim()) continue
    const frag = doc.createDocumentFragment()
    for (const token of node.nodeValue.split(/(\s+)/)) {
      if (!token) continue
      if (!token.trim()) { frag.appendChild(doc.createTextNode(token)); continue }
      const span = doc.createElement('span')
      span.className = PART_CLASS + ' ob-word'
      // inline boxes ignore transforms, so every piece becomes inline-block
      span.style.display = 'inline-block'
      span.textContent = token
      frag.appendChild(span)
    }
    node.parentNode.replaceChild(frag, node)
  }
}

function splitLines(el) {
  const doc = el.ownerDocument
  const view = doc.defaultView
  const groups = []
  let current = []
  for (const node of [...el.childNodes]) {
    if (node.nodeName === 'BR') { groups.push(current); current = []; node.remove(); continue }
    // an element the ad already lays out as a block is a line of its own
    if (node.nodeType === 1 && view.getComputedStyle(node).display !== 'inline') {
      if (current.length) groups.push(current)
      groups.push([node])
      current = []
      continue
    }
    current.push(node)
  }
  if (current.length) groups.push(current)
  for (const group of groups) {
    if (!group.length || !group.some((n) => (n.textContent || '').trim())) continue
    const span = doc.createElement('span')
    span.className = PART_CLASS + ' ob-line'
    span.style.display = 'block'
    group[0].parentNode.insertBefore(span, group[0])
    for (const node of group) span.appendChild(node)
  }
}

function unsplitText(el) {
  const parts = partsOf(el)
  const selectors = parts.map(selectorFor)
  for (const part of parts) {
    const isLine = part.classList.contains('ob-line')
    const parent = part.parentNode
    const wasLast = !part.nextElementSibling
    while (part.firstChild) parent.insertBefore(part.firstChild, part)
    if (isLine && !wasLast) parent.insertBefore(el.ownerDocument.createElement('br'), part)
    part.remove()
  }
  for (const bp of Object.keys(state.overrides)) {
    for (const sel of selectors) delete state.overrides[bp][sel]
  }
  for (const sel of selectors) { delete state.text[sel]; hidden.delete(sel) }
  el.normalize()
}

function splitText(el, mode) {
  if (partsOf(el).length) unsplitText(el)
  if (mode === 'words') splitWords(el)
  else splitLines(el)
  // the wrappers are content, so they ride along in the text override and come
  // back on the next load
  state.text[selectorFor(el)] = el.innerHTML
  selectElement(el)
  rebuildLive()
  const parts = partsOf(el)
  saveStatus.textContent = parts.length
    ? `Split into ${parts.length} ${mode === 'words' ? 'words' : 'lines'} — each has its own track now.`
    : 'Nothing to split in that layer.'
  saveStatus.className = parts.length ? 'ok' : 'bad'
}

function staggerElements(els, opts) {
  if (!els.length) return 0
  els.forEach((el, i) => {
    const entry = entryFor(selectorFor(el), true)
    entry.in = {
      preset: opts.preset,
      delay: Math.max(0, Math.round(opts.start + i * opts.step)),
      duration: Math.max(50, Math.round(opts.duration)),
      ease: suggestedEase(opts.preset) || 'ease-out',
      opts: defaultsFor(opts.preset),
    }
  })
  rebuildLive()
  return els.length
}

function staggerTargets() {
  if (!selectedEl) return []
  const parts = partsOf(selectedEl)
  if (parts.length) return parts
  return [...selectedEl.children].filter((c) => isEditable(c, editDoc()))
}

function staggerOpts() {
  return {
    preset: $('stagger-preset').value,
    start: parseInt($('stagger-start').value, 10) || 0,
    step: parseInt($('stagger-step').value, 10) || 0,
    duration: parseInt($('stagger-duration').value, 10) || 500,
  }
}

on($('split-lines-btn'), 'click', () => selectedEl && splitText(selectedEl, 'lines'))
on($('split-words-btn'), 'click', () => selectedEl && splitText(selectedEl, 'words'))
on($('unsplit-btn'), 'click', () => {
  if (!selectedEl) return
  unsplitText(selectedEl)
  state.text[selectedSelector] = selectedEl.innerHTML
  selectElement(selectedEl)
  rebuildLive()
})

on($('stagger-btn'), 'click', () => {
  const targets = staggerTargets()
  const n = staggerElements(targets, staggerOpts())
  if (!n) {
    saveStatus.textContent = 'Split the layer first — there is nothing inside it to stagger.'
    saveStatus.className = 'bad'
    return
  }
  saveStatus.textContent = `Staggered ${n} parts.`
  saveStatus.className = 'ok'
  seek(Math.max(0, staggerOpts().start - 150))
  play()
})

on($('stagger-clear-btn'), 'click', () => {
  for (const el of staggerTargets()) {
    const entry = entryFor(selectorFor(el))
    if (entry) { delete entry.in; delete entry.out }
  }
  rebuildLive()
})

/** A staged entrance for the whole creative, back to front — the difference
 *  between a template that looks dead and one that reads as an ad. */
function autoStage() {
  const els = [...sceneLayerElements()].sort((a, b) => effectiveZIndex(a) - effectiveZIndex(b))
  if (!els.length) return
  // with a loop mark set, a pass has to be self-contained: everything enters,
  // holds, and leaves again inside the loop body, so the second pass starts
  // from the same empty stage the first one did
  const loopEnd = loopEndMs() || timelineDuration()
  const specFor = (slot, preset, delay, duration) => ({
    preset,
    delay: Math.max(0, Math.round(delay)),
    duration: Math.round(duration),
    ease: suggestedEase(preset) || (slot === 'in' ? 'ease-out' : 'ease-in'),
    opts: defaultsFor(preset),
  })

  let t = 120
  const staged = []
  for (const el of els) {
    const entry = entryFor(selectorFor(el), true)
    const cls = (el.classList[0] || '') + ' ' + el.tagName.toLowerCase()
    const isArt = /art|photo|image|img|bg|scrim|panel|blob/i.test(cls)
    const isCta = /cta|btn|button/i.test(cls)
    const preset = isArt ? 'fade-in' : isCta ? 'pop-in' : 'slide-in-up'
    const duration = isArt ? 700 : 520
    entry.in = specFor('in', preset, t, duration)
    if (el.tagName === 'IMG' && !entry.amb) {
      const ambSpan = Math.max(1200, timelineDuration() - t - duration)
      entry.amb = { preset: 'slow-zoom', delay: t + duration, duration: ambSpan, ease: 'ease-in-out', opts: defaultsFor('slow-zoom') }
    }
    staged.push({ entry, isArt, isCta, inEnd: t + duration })
    t += isArt ? 180 : 260
  }

  // The loop mark goes where the composition is whole: after the last entrance
  // has settled and before anything leaves. That way a pass ends on the full
  // creative rather than on an empty stage, and the exits — staged past the
  // mark, in the outro — play once, after the final pass.
  const EXIT_MS = 380
  const GAP_MS = 120
  const lastIn = Math.max(...staged.map((x) => x.inEnd))
  const exitSpan = EXIT_MS + GAP_MS * (staged.length - 1)
  const mark = Math.max(lastIn + 200, Math.min(loopEnd, timelineDuration() - exitSpan - 120))
  state.timeline.loopEnd = Math.round(mark)

  // exits leave in the same order, the whole run fitting between the mark and
  // the end of the timeline; the stagger tightens rather than overrunning
  const firstExitStart = mark + 120
  const lastExitStart = Math.max(firstExitStart, timelineDuration() - 60 - EXIT_MS)
  const step = staged.length > 1 ? Math.min(GAP_MS, (lastExitStart - firstExitStart) / (staged.length - 1)) : 0
  staged.forEach((x, i) => {
    const preset = x.isArt ? 'fade-out' : x.isCta ? 'shrink-out' : 'slide-out-down'
    x.entry.out = specFor('out', preset, firstExitStart + i * step, EXIT_MS)
    // the bar's ends follow the animations again
    delete x.entry.startMs
    delete x.entry.endMs
  })
  syncLoopUi()

  rebuildLive()
  seek(0)
  play()
  saveStatus.textContent = `Staged ${els.length} layers — they enter and hold inside the ${(mark / 1000).toFixed(1)}s loop body,`
    + ` then leave once in the outro after the last pass.`
  saveStatus.className = 'ok'
}

on($('layers-stage-btn'), 'click', autoStage)

// --- adding elements --------------------------------------------------------

let addedCount = 0

function addElement(kind, at) {
  const doc = editDoc()
  const scene = sceneOf(doc)
  if (!scene) return
  addedCount++
  const el = doc.createElement(kind === 'image' ? 'img' : 'div')
  el.className = kind === 'image' ? 'ob-img' : kind === 'button' ? 'ob-btn' : 'ob-text'
  // Position lives in the override state, never in an inline style: an inline
  // left/top outranks the generated stylesheet, which left a freshly added
  // layer pinned in place no matter how far you dragged it.
  // A CTA is never a real <a> here — the whole ad is already one clickthrough
  // <a class="ad" href=...>, and a nested <a> is invalid HTML and unclickable
  // in most browsers. "Button" is this span-with-a-pill-background look.
  let box
  if (kind === 'image') {
    el.alt = ''
    el.setAttribute('src', 'assets/')
    el.style.cssText = 'position:absolute;height:auto'
    box = {
      left: at ? round(Math.max(0, Math.min(80, at.xPct - 20))) : 30,
      top: at ? round(Math.max(0, Math.min(85, at.yPct - 15))) : 30,
      width: 40,
    }
  } else if (kind === 'button') {
    el.textContent = 'Shop now'
    el.style.cssText = 'position:absolute;display:inline-block;font-size:14px;font-weight:700;line-height:1;color:#fff;background:#ff5a3c;padding:9px 16px;border-radius:999px;white-space:nowrap'
    box = { left: at ? round(Math.max(0, Math.min(90, at.xPct))) : 8, top: at ? round(Math.max(0, Math.min(90, at.yPct))) : 8 }
  } else {
    el.textContent = 'New text'
    el.style.cssText = 'position:absolute;font-size:16px;font-weight:800;line-height:1.15;color:#fff;text-shadow:0 1px 6px rgba(0,0,0,.4)'
    box = { left: at ? round(Math.max(0, Math.min(90, at.xPct))) : 8, top: at ? round(Math.max(0, Math.min(90, at.yPct))) : 8 }
  }
  scene.appendChild(el)
  const entry = entryFor(selectorFor(el), true)
  entry.absolute = true
  entry.left = box.left
  entry.top = box.top
  if (box.width != null) entry.width = box.width
  entry.zIndex = Math.max(9, ...sceneLayerElements().map((n) => effectiveZIndex(n) || 0) , 0) + 1
  rebuildLive()
  selectElement(el)
  if (kind === 'text' || kind === 'button') startTextEdit(el)
  else {
    saveStatus.textContent = 'Image layer added — click an asset on the left to fill it.'
    saveStatus.className = ''
  }
}

on($('add-text-btn'), 'click', () => addElement('text'))
on($('add-button-btn'), 'click', () => addElement('button'))

/** ＋ Image asks for the picture first — an empty image layer is a dead end. */
on($('add-image-btn'), 'click', () => {
  const picker = $('add-image-input')
  picker.value = ''
  picker.click()
})

on($('add-image-input'), 'change', async () => {
  const file = $('add-image-input').files[0]
  if (!file) return
  saveStatus.textContent = `Uploading ${file.name}…`
  saveStatus.className = ''
  const json = await uploadFile(file)
  if (!json.ok) {
    saveStatus.textContent = 'Upload failed: ' + json.error
    saveStatus.className = 'bad'
    return
  }
  const relSrc = relativeTo(adDir(), json.path)
  addElement('image')
  if (selectedEl && selectedEl.tagName === 'IMG') setImageSrc(selectedEl, relSrc)
  refreshAssets()
  refreshBudget()
  saveStatus.textContent = `Added ${relSrc} — drag it to place, handles to resize.`
  saveStatus.className = 'ok'
})
const deleteBtn = $('delete-el-btn')

function deleteSelectedLayer() {
  if (!selectedEl) return
  const sel = selectedSelector
  selectedEl.remove()
  for (const bp of Object.keys(state.overrides)) delete state.overrides[bp][sel]
  delete state.text[sel]
  delete state.images[sel]
  clearSelection()
  rebuildLive()
}

on(deleteBtn, 'click', async () => {
  if (!selectedEl) return
  // ob-text / ob-img are layers this editor itself added — safe to remove outright.
  // Anything else came from the template's own HTML, so it gets a confirm step —
  // a styled dialog, not native confirm(), which some embedding browsers
  // suppress silently and made delete look broken with zero feedback.
  if (selectedEl.classList.contains('ob-text') || selectedEl.classList.contains('ob-img')) {
    deleteSelectedLayer()
    return
  }
  const ok = await confirmDialog({
    title: 'Delete layer?',
    body: `Delete ${labelFor(selectedEl)} from this size's HTML? This removes it from the file on the next save.`,
    confirmLabel: 'Delete',
  })
  if (ok) deleteSelectedLayer()
})

// --- inspector: position ----------------------------------------------------

;['p-left', 'p-top', 'p-width', 'p-height', 'p-rotate'].forEach((id) => {
  const key = id === 'p-rotate' ? 'rotate' : id.slice(2)
  on($(id), 'input', (e) => {
    if (!selectedEl) return
    const entry = entryFor(selectedSelector, true)
    entry[key] = parseFloat(e.target.value) || 0
    if (key !== 'rotate' && getComputedStyle(selectedEl).position === 'static') entry.absolute = true
    rebuildLive()
    requestAnimationFrame(syncSelectionOutline)
  })
})

on($('reset-el'), 'click', () => {
  if (!selectedEl) return
  delete state.overrides[currentBp()][selectedSelector]
  rebuildLive()
  loadFieldsForSelection()
  placeBox(selBox, boxFor(selectedEl), 'sel-outline', labelFor(selectedEl), 0)
})

// --- inspector: animation ---------------------------------------------------

function fillPresetSelect(select, dir) {
  select.innerHTML = presetsFor(dir).map((p) => `<option value="${p.name}">${p.label}</option>`).join('')
}
fillPresetSelect($('in-preset'), 'in')
fillPresetSelect($('out-preset'), 'out')
fillPresetSelect($('amb-preset'), 'amb')
fillPresetSelect($('stagger-preset'), 'in')
$('stagger-preset').value = 'slide-in-up'

const KNOB_META = {
  distance: { label: 'Distance', unit: 'px', step: 2 },
  scale: { label: 'Scale from', unit: '×', step: 0.05 },
  degrees: { label: 'Rotation', unit: '°', step: 1 },
  blur: { label: 'Blur', unit: 'px', step: 1 },
  fromx: { label: 'From X', unit: 'px', step: 1 },
  fromy: { label: 'From Y', unit: 'px', step: 1 },
  fade: { label: 'Fade', unit: '', step: 1, boolean: true },
}

function renderKnobs(slot) {
  const host = $(`${slot}-knobs`)
  const preset = $(`${slot}-preset`).value
  const spec = selectedSelector ? entryFor(selectedSelector)?.[slot] : null
  host.innerHTML = ''
  for (const knob of ANIMS[preset]?.knobs || []) {
    const meta = KNOB_META[knob] || { label: knob, unit: '', step: 1 }
    const value = spec?.opts?.[knob] ?? defaultsFor(preset)[knob]
    const row = document.createElement('div')
    row.className = 'field-row'
    row.innerHTML = meta.boolean
      ? `<label>${meta.label}</label><select data-knob="${knob}"><option value="1">yes</option><option value="0">no</option></select>`
      : `<label>${meta.label}</label><input type="number" step="${meta.step}" data-knob="${knob}" value="${value ?? 0}"><span class="unit">${meta.unit}</span>`
    if (meta.boolean) row.querySelector('select').value = value === false ? '0' : '1'
    host.appendChild(row)
  }
  host.querySelectorAll('[data-knob]').forEach((input) => {
    input.addEventListener('input', () => commitAnim(slot))
    input.addEventListener('change', () => commitAnim(slot))
  })
}

function readKnobs(slot) {
  const opts = {}
  $(`${slot}-knobs`).querySelectorAll('[data-knob]').forEach((input) => {
    const knob = input.dataset.knob
    opts[knob] = KNOB_META[knob]?.boolean ? input.value === '1' : parseFloat(input.value)
  })
  return opts
}

function commitAnim(slot) {
  if (!selectedEl) return
  const preset = $(`${slot}-preset`).value
  const entry = entryFor(selectedSelector, true)
  if (preset === 'none') {
    delete entry[slot]
  } else {
    entry[slot] = {
      preset,
      delay: Math.max(0, parseInt($(`${slot}-delay`).value, 10) || 0),
      duration: Math.max(1, parseInt($(`${slot}-duration`).value, 10) || 1),
      ease: $(`${slot}-ease`) ? $(`${slot}-ease`).value : (suggestedEase(preset) || 'ease-in-out'),
      opts: readKnobs(slot),
    }
  }
  rebuildLive()
  schedulePreview(slot)
}

let previewTimer = null

/** Play the edit back. Without this an animation change is invisible: the
 *  canvas sits on the settled frame, where every entrance has already run. */
function schedulePreview(slot) {
  clearTimeout(previewTimer)
  previewTimer = setTimeout(() => previewSlot(slot), 220)
}

function previewSlot(slot) {
  const spec = (entryFor(selectedSelector) || {})[slot]
  if (!spec) return
  seek(Math.max(0, spec.delay - 150))
  play()
}

for (const slot of ['in', 'out', 'amb']) {
  on($(`${slot}-preset`), 'change', () => {
    const preset = $(`${slot}-preset`).value
    const ease = suggestedEase(preset)
    const easeSelect = $(`${slot}-ease`)
    if (ease && easeSelect && [...easeSelect.options].some((o) => o.value === ease)) easeSelect.value = ease
    if (selectedEl && preset !== 'none') {
      const entry = entryFor(selectedSelector, true)
      const fresh = !entry[slot]
      entry[slot] = { ...(entry[slot] || {}), preset, opts: defaultsFor(preset) }
      // a newly picked entrance/exit lands where the layer appears/disappears,
      // since the clip's ends are the schedule and this is only the motion
      if (fresh) {
        const { startMs, endMs } = clipRange(entry, timelineDuration())
        const duration = Math.max(1, parseInt($(`${slot}-duration`).value, 10) || 600)
        const delay = slot === 'in' ? startMs : slot === 'out' ? Math.max(0, endMs - duration) : startMs
        $(`${slot}-delay`).value = delay
        $(`${slot}-duration`).value = duration
      }
    }
    renderKnobs(slot)
    commitAnim(slot)
  })
  for (const field of ['delay', 'duration', 'ease']) {
    const input = $(`${slot}-${field}`)
    if (!input) continue // the ambient slot carries the preset's own easing
    on(input, 'input', () => commitAnim(slot))
    on(input, 'change', () => commitAnim(slot))
  }
}

function loadFieldsForSelection() {
  const box = boxFor(selectedEl)
  const existing = entryFor(selectedSelector) || {}
  $('p-left').value = round(existing.left ?? box.leftPct)
  $('p-top').value = round(existing.top ?? box.topPct)
  $('p-width').value = round(existing.width ?? box.widthPct)
  $('p-height').value = round(existing.height ?? box.heightPct)
  $('p-rotate').value = round(existing.rotate ?? 0)
  const textEditable = isTextEditable(selectedEl)
  if ($('font-size-row')) $('font-size-row').style.display = textEditable ? 'flex' : 'none'
  if ($('font-size-hint')) $('font-size-hint').style.display = textEditable ? 'block' : 'none'
  if (textEditable) $('p-font-size').value = Math.max(12, Math.round(fontSizeForSelection(existing)))
  const fallbackDelay = { in: 0, out: Math.max(0, timelineDuration() - 600), amb: 600 }
  const fallbackDuration = { in: 600, out: 400, amb: 4000 }
  for (const slot of ['in', 'out', 'amb']) {
    const spec = existing[slot]
    $(`${slot}-preset`).value = spec?.preset || 'none'
    $(`${slot}-delay`).value = spec?.delay ?? fallbackDelay[slot]
    $(`${slot}-duration`).value = spec?.duration ?? fallbackDuration[slot]
    const easeSelect = $(`${slot}-ease`)
    if (spec?.ease && easeSelect && [...easeSelect.options].some((o) => o.value === spec.ease)) easeSelect.value = spec.ease
    renderKnobs(slot)
  }
  if ($('animations-pane').style.display !== 'none') renderAnimationsPane()
}

on($('preview-el-btn'), 'click', () => {
  const entry = entryFor(selectedSelector) || {}
  seek(Math.max(0, (entry.in?.delay ?? 0) - 150))
  play()
})

on($('img-src'), 'change', (e) => {
  if (!selectedEl || selectedEl.tagName !== 'IMG') return
  const val = e.target.value.trim()
  state.images[selectedSelector] = val
  selectedEl.src = val
})

function setSelectedFontSize(value) {
  if (!selectedEl || !isTextEditable(selectedEl)) return
  const n = Math.max(12, Number(value) || 12)
  const entry = entryFor(selectedSelector, true)
  entry.fontSizeBySize = entry.fontSizeBySize || {}
  entry.fontSizeBySize[currentFormatKey()] = n
  $('p-font-size').value = n
  rebuildLive()
  requestAnimationFrame(syncSelectionOutline)
}

on($('p-font-size'), 'input', (e) => setSelectedFontSize(e.target.value))
on($('p-font-size'), 'change', (e) => setSelectedFontSize(e.target.value))

// --- layers -----------------------------------------------------------------

const layersList = $('layers-list')

function sceneLayerElements() {
  const doc = editDoc()
  const scene = doc && doc.querySelector('.scene')
  if (!scene) return []
  return Array.from(scene.children).filter((el) => isEditable(el, doc))
}

function effectiveZIndex(el) {
  const override = entryFor(selectorFor(el))?.zIndex
  if (override != null) return override
  const z = parseInt(getComputedStyle(el).zIndex, 10)
  return Number.isFinite(z) ? z : 0
}

function orderedLayers() {
  return sceneLayerElements()
    .map((el, i) => ({ el, i }))
    .sort((a, b) => effectiveZIndex(b.el) - effectiveZIndex(a.el) || b.i - a.i)
    .map((x) => x.el)
}

/**
 * The rows the layers panel and the timeline share: every scene-level layer,
 * with its split pieces listed underneath it so each one can be retimed on its
 * own track.
 */
function layerRows() {
  const rows = []
  for (const el of orderedLayers()) {
    rows.push({ el, part: false })
    for (const piece of partsOf(el)) rows.push({ el: piece, part: true })
  }
  return rows
}

function renderLayers() {
  const rows = layerRows()
  const els = rows.map((r) => r.el)
  if (!els.length) {
    layersList.innerHTML = '<div class="hint" style="padding:8px 10px">No layers — load an ad or pick a template.</div>'
    return
  }
  layersList.innerHTML = ''
  const tops = rows.filter((r) => !r.part).map((r) => r.el)
  rows.forEach(({ el, part }) => {
    const sel = selectorFor(el)
    const topIndex = tops.indexOf(el)
    const row = document.createElement('div')
    row.className = 'layer-row' + (part ? ' part' : '')
      + (el === selectedEl ? ' selected' : '') + (multi.size > 1 && multi.has(el) ? ' co-selected' : '')
    row.dataset.layerKey = sel
    row.innerHTML = `
      <button class="eye${hidden.has(sel) ? ' off' : ''}" title="Show / hide while editing">${hidden.has(sel) ? ICONS.eyeOff : ICONS.eye}</button>
      <span class="ltype" title="${typeIconFor(el).title}">${typeIconFor(el).icon}</span>
      <span class="lname" title="${sel}">${labelFor(el)}</span>
      ${part ? '' : `<button class="restack" title="Drag to restack — up is in front">${ICONS.drag}</button>`}
    `
      row.querySelector('.lname').addEventListener('click', (e) => {
      // ctrl/⌘/shift builds up a set to group; a plain click replaces it
      if ((e.ctrlKey || e.metaKey || e.shiftKey) && !part) {
        if (selectedEl) multi.add(selectedEl)
        if (multi.has(el) && multi.size > 1 && el !== selectedEl) multi.delete(el)
        else multi.add(el)
        selectElement(el)
      } else {
        multi = new Set([el])
        selectElement(el)
      }
    })
    row.querySelector('.eye').addEventListener('click', () => {
      if (hidden.has(sel)) hidden.delete(sel); else hidden.add(sel)
      rebuildLive()
    })
    if (!part) {
      row.dataset.topIndex = topIndex
      row.querySelector('.restack').addEventListener('pointerdown', (e) => startLayerDrag(e, tops, topIndex))
    }
    layersList.appendChild(row)
  })
}

/**
 * Drag a layer row up or down to restack. Rows are grouped: a split layer's
 * pieces travel with their parent, so the drop targets are the top-level rows
 * and the indicator snaps to the gaps between those groups.
 */
function startLayerDrag(e, tops, index) {
  e.preventDefault()
  e.stopPropagation()
  const groups = [...layersList.querySelectorAll('.layer-row')]
    .filter((r) => r.dataset.topIndex !== undefined)
    .map((r) => ({ top: r.offsetTop, height: r.offsetHeight, node: r }))
  if (groups.length < 2) return
  // a group runs from its own row down to the next top-level row
  groups.forEach((g, i) => { g.bottom = i + 1 < groups.length ? groups[i + 1].top : layersList.scrollHeight })

  const line = document.createElement('div')
  line.className = 'drop-line'
  layersList.appendChild(line)
  groups[index].node.classList.add('dragging')

  let target = index
  const place = (ev) => {
    const y = ev.clientY - layersList.getBoundingClientRect().top + layersList.scrollTop
    target = groups.findIndex((g) => y < (g.top + g.bottom) / 2)
    if (target < 0) target = groups.length
    line.style.top = (target < groups.length ? groups[target].top : layersList.scrollHeight) + 'px'
  }
  place(e)

  trackPointer(e, place, () => {
    line.remove()
    groups[index].node.classList.remove('dragging')
    // an insertion point at or just past the row's own slot is a no-op
    if (target === index || target === index + 1) return
    const copy = [...tops]
    const [moved] = copy.splice(index, 1)
    copy.splice(target > index ? target - 1 : target, 0, moved)
    restack(copy)
  }, layersList)
}

function restack(sorted) {
  sorted.forEach((el, i) => { entryFor(selectorFor(el), true).zIndex = sorted.length - i })
  rebuildLive()
  syncSelectionOutline()
}

on($('layers-text-front-btn'), 'click', () => {
  const rank = (el) => {
    const cls = el.classList[0] || ''
    if (['copy', 'brand', 'cta', 'ob-text'].includes(cls)) return 2
    if (['scrim', 'panel'].includes(cls)) return 0
    return 1
  }
  restack([...sceneLayerElements()].sort((a, b) => rank(b) - rank(a)))
})

// --- timeline ---------------------------------------------------------------

const ruler = $('tl-ruler')
const tracks = $('tl-tracks')
const playhead = $('playhead')
const tlTime = $('tl-time')
let playing = false
let playStartedAt = 0
let playFrom = 0
let cursor = 0
const loopMark = $('loop-mark')
let syncingTimelineScroll = false

/**
 * The layer names and tracks are rendered in separate columns so the track
 * area can scroll horizontally. Their vertical scroll position is still one
 * shared timeline position; keep the hand-off guarded so a browser does not
 * bounce between the two scroll containers while it dispatches scroll events.
 */
function syncTimelineScroll(source) {
  if (syncingTimelineScroll) return
  const maxLayersScroll = Math.max(0, layersList.scrollHeight - layersList.clientHeight)
  const maxTracksScroll = Math.max(0, tracks.scrollHeight - tracks.clientHeight)
  const nextTop = Math.max(0, Math.min(source.scrollTop, maxLayersScroll, maxTracksScroll))
  if (layersList.scrollTop === nextTop && tracks.scrollTop === nextTop) return
  syncingTimelineScroll = true
  layersList.scrollTop = nextTop
  tracks.scrollTop = nextTop
  syncingTimelineScroll = false
}

// The transport is a full-width timeline header. The ruler keeps its own
// compact height so its tracks stay aligned with the layer rows below.
const tlTransport = $('tl-transport')
function syncRulerHeight() {
  ruler.style.height = ''
}
rulerObserver = new ResizeObserver(syncRulerHeight)
rulerObserver.observe(tlTransport)
syncRulerHeight()

function timelineDuration() {
  return Math.max(500, parseInt($('tl-duration').value, 10) || 8000)
}

// what the duration field said last, so a change can be read as a rescale
let lastDuration = 8000

function setTimingMode(shared) {
  ensureTimelineModel()
  rememberActiveTimeline()
  state.timelineMode = shared ? 'shared' : 'per-size'
  if (shared) {
    for (const size of projectSizes()) state.timelineBySize[sizeKey(size.w, size.h)] = cloneData(state.timeline)
  } else if (activeTimelineKey && !state.timelineBySize[activeTimelineKey]) {
    state.timelineBySize[activeTimelineKey] = cloneData(state.timeline)
  }
  const timingScope = $('tl-scope')
  if (timingScope) timingScope.textContent = shared ? 'Shared across formats' : 'Per format'
  rebuildLive()
}

on($('tl-shared'), 'change', (e) => setTimingMode(e.target.checked))

/**
 * Changing the total length compresses (or stretches) the whole storyboard to
 * fit it: every delay, both ends of every clip and the loop mark move in
 * proportion, so the choreography survives. Entrance and exit durations are
 * left alone — a 500ms slide is a 500ms slide whether the ad runs 6s or 10s,
 * and scaling those is what makes a shortened banner look sluggish.
 */
function rescaleTimeline(factor) {
  const total = timelineDuration()
  const fit = (ms) => Math.max(0, Math.min(total, Math.round(ms * factor)))
  for (const bucket of Object.values(state.overrides)) {
    for (const entry of Object.values(bucket)) {
      for (const slot of ['in', 'out', 'amb']) {
        if (!entry[slot]) continue
        entry[slot].delay = fit(entry[slot].delay)
        // an ambient loop is a span rather than a beat: it should still cover
        // the same share of the timeline afterwards
        if (slot === 'amb') entry[slot].duration = Math.max(200, Math.round(entry[slot].duration * factor))
      }
      if (entry.startMs != null) entry.startMs = fit(entry.startMs)
      if (entry.endMs != null) entry.endMs = fit(entry.endMs)
    }
  }
  if (state.timeline.loopEnd) {
    state.timeline.loopEnd = Math.max(500, Math.min(total, Math.round(state.timeline.loopEnd * factor)))
  }
}

on($('tl-duration'), 'change', () => {
  const next = timelineDuration()
  const factor = lastDuration > 0 ? next / lastDuration : 1
  state.timeline.duration = next
  lastDuration = next
  if (factor !== 1) rescaleTimeline(factor)
  rememberActiveTimeline()
  syncLoopUi()
  rebuildLive()
})

// zoom 1 = the whole timeline fits the available width; above that the track
// area scrolls horizontally and the ruler is translated to match
let zoom = 1
const ZOOM_MIN = 1
const ZOOM_MAX = 16

/**
 * A little dead air is drawn past the end of the timeline. A clip that runs to
 * the very last frame and one that stops just short look identical when the
 * ruler ends exactly at the duration — with the tail there, "stays to the end"
 * reads as a bar that crosses into the shaded zone.
 */
const TAIL_MS = 250

/** Google's rule: an ad's motion has to stop inside 30 seconds. */
const MOTION_CAP_MS = 30000

/** What the track area spans: the ad's duration plus the tail. */
function viewDuration() {
  return timelineDuration() + TAIL_MS
}

/** Everything the track area draws: the authored timeline plus a small tail. */
function viewSpan() {
  return timelineDuration() + TAIL_MS
}

/** Pixel width of the full timeline at the current zoom. One pixel is left on
 *  the table so rounding never spills the content past the viewport and turns
 *  a fit-to-width timeline into a scrolling one. */
function contentWidth() {
  return Math.max(1, Math.floor(tracks.clientWidth) - 1) * zoom
}

function msToPx(ms) {
  return (ms / viewSpan()) * contentWidth()
}

/** A pixel *distance* for a duration, mirroring pxToMsDelta. */
function msToPxDelta(ms) {
  return (ms / viewSpan()) * contentWidth()
}

/** A pixel position on the track area, as a time on the timeline. */
function pxToMs(px) {
  return (px / contentWidth()) * viewSpan()
}

/** A pixel *distance*, as a duration — no lead offset, or every drag would
 *  jump by a quarter second the moment it started. */
function pxToMsDelta(px) {
  return (px / contentWidth()) * viewSpan()
}

function setZoom(z) {
  const next = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, z))
  if (next === zoom) return
  // keep whatever is under the middle of the view roughly put
  const centerMs = pxToMs(tracks.scrollLeft + tracks.clientWidth / 2)
  zoom = next
  renderTimeline()
  tracks.scrollLeft = msToPx(centerMs) - tracks.clientWidth / 2
  syncRulerScroll()
  positionPlayhead()
}

let rulerInner = null

function renderRuler() {
  const total = timelineDuration()
  const perSec = contentWidth() / (viewSpan() / 1000)
  const stepMs = perSec > 220 ? 100 : perSec > 90 ? 250 : perSec > 40 ? 500 : 1000
  ruler.innerHTML = ''
  rulerInner = document.createElement('div')
  rulerInner.id = 'tl-ruler-inner'
  rulerInner.style.width = contentWidth() + 'px'
  for (let t = 0; t <= total; t += stepMs) {
    const tick = document.createElement('div')
    tick.className = 'tick'
    tick.style.left = msToPx(t) + 'px'
    if (t % 1000 === 0) tick.innerHTML = `<span>${t / 1000}s</span>`
    rulerInner.appendChild(tick)
  }
  ruler.appendChild(rulerInner)
  syncRulerScroll()
}

/** The ruler has no scrollbar of its own — it rides along with the tracks. */
function syncRulerScroll() {
  if (rulerInner) rulerInner.style.transform = `translateX(${-tracks.scrollLeft}px)`
}

/** Motion the ad's own stylesheet already performs, shown so the timeline
 *  reflects the real creative rather than only what this editor added. */
function inheritedAnim(el) {
  const cs = getComputedStyle(el)
  const name = (cs.animationName || 'none').split(',')[0].trim()
  if (!name || name === 'none' || name.startsWith('ob-')) return null
  const dur = parseFloat(cs.animationDuration) * 1000 || 0
  const delay = parseFloat(cs.animationDelay) * 1000 || 0
  // ambient loops (drifting blobs and the like) are not entrances — they have
  // no place on a storyboard track
  if (!dur || (cs.animationIterationCount || '').split(',')[0].trim() === 'infinite') return null
  return { name, delay: Math.max(0, delay), duration: dur }
}

const CAP_MIN_PX = 14

/**
 * One clip per layer, always. The bar is *when the layer is on screen* — drag
 * its ends to retime the reveal and the hide, drag the middle to slide the
 * whole layer. That is visibility scheduling and nothing more: entrances and
 * exits are chosen in the In / Out pickers, and a layer that has one gets a
 * coloured cap drawn inside the bar, at its own delay, with its own draggable
 * edge. Dragging the bar's ends never invents an animation.
 */
/**
 * The bar's ends. Where the user has not said otherwise, an entrance implies
 * the layer appears as it starts and an exit implies it is gone once the exit
 * has finished — so a layer with animations never gets a hard visibility cut
 * on top of its own motion.
 */
function clipRange(entry, total) {
  const inSpec = entry.in && entry.in.preset !== 'none' ? entry.in : null
  const outSpec = entry.out && entry.out.preset !== 'none' ? entry.out : null
  const impliedStart = inSpec ? inSpec.delay : 0
  const impliedEnd = outSpec ? outSpec.delay + outSpec.duration : total
  const startMs = Math.max(0, Math.min(total, entry.startMs ?? impliedStart))
  const endMs = Math.max(startMs + MIN_CLIP_MS, Math.min(total, entry.endMs ?? impliedEnd))
  return { startMs, endMs }
}

function renderTimeline() {
  renderRuler()
  tracks.innerHTML = ''
  layerRows().forEach(({ el, part }) => {
    const sel = selectorFor(el)
    const entry = entryFor(sel) || {}
    const inSpec = entry.in && entry.in.preset !== 'none' ? entry.in : null
    const outSpec = entry.out && entry.out.preset !== 'none' ? entry.out : null
    const ambSpec = entry.amb && entry.amb.preset !== 'none' ? entry.amb : null
    const total = timelineDuration()

    const { startMs, endMs } = clipRange(entry, total)

    const track = document.createElement('div')
    track.className = 'track' + (part ? ' part' : '') + (el === selectedEl ? ' selected' : '')
    track.dataset.layerKey = sel
    track.style.width = contentWidth() + 'px'
    // the bare space left of the bar is the layer simply not on screen yet —
    // give it a tooltip too, since the clip element that explains this on
    // hover doesn't cover that stretch of the track
    if (startMs > 0) track.title = `Not on screen until ${(startMs / 1000).toFixed(2)}s`

    const clip = document.createElement('div')
    clip.className = 'clip' + (el === selectedEl ? ' selected' : '')
    const clipLeft = msToPx(startMs)
    clip.style.left = clipLeft + 'px'
    clip.style.width = Math.max(2 * CAP_MIN_PX, Math.min(msToPxDelta(endMs - startMs), contentWidth() - clipLeft)) + 'px'
    clip.title = `${labelFor(el)} — on screen ${(startMs / 1000).toFixed(2)}s → ${(endMs / 1000).toFixed(2)}s`
                 + '\nDrag the ends to retime when it appears and disappears, the middle to slide it.'

    // the layer's name already lives in the row to the left — the bar itself
    // only needs to say what's happening on it, if anything (an ambient loop)
    const hold = document.createElement('div')
    hold.className = 'hold'
    hold.textContent = ambSpec ? (ANIMS[ambSpec.preset]?.label || ambSpec.preset) : ''
    clip.appendChild(hold)

    // an entrance/exit is drawn where it actually runs, inside the bar
    const capFor = (slot, spec) => {
      if (!spec) return
      const cap = document.createElement('div')
      cap.className = 'cap ' + slot
      cap.style.left = msToPxDelta(spec.delay - startMs) + 'px'
      cap.style.width = Math.max(CAP_MIN_PX, msToPxDelta(spec.duration)) + 'px'
      cap.textContent = (ANIMS[spec.preset]?.label || spec.preset).replace(/ \(.*/, '')
      cap.title = `${slot === 'in' ? 'In' : 'Out'}: ${spec.preset}, ${spec.delay}ms +${spec.duration}ms`
                  + '\nDrag to move it, its right edge to change the duration, double-click to clear it.'
      const edge = document.createElement('div')
      edge.className = 'grip cap-edge'
      edge.style.right = '0'
      cap.appendChild(edge)
      cap.addEventListener('pointerdown', (e) => {
        e.stopPropagation()
        startClipDrag(e, el, sel, e.target === edge ? `${slot}-length` : `${slot}-start`)
      })
      cap.addEventListener('dblclick', (e) => { e.stopPropagation(); clearAnim(sel, slot) })
      clip.appendChild(cap)
    }
    capFor('in', inSpec)
    capFor('out', outSpec)

    // an empty slot gets a small ＋ at that end of the bar: one click gives the
    // layer a fade there and opens the animation picker to swap it for another
    const addBtn = (slot) => {
      const btn = document.createElement('button')
      btn.className = 'cap-add ' + slot
      btn.innerHTML = ICONS.plus
      btn.title = slot === 'in' ? 'Add an entrance (fade in)' : 'Add an exit (fade out)'
      btn.addEventListener('pointerdown', (e) => e.stopPropagation())
      btn.addEventListener('click', (e) => { e.stopPropagation(); addAnimSlot(el, sel, slot) })
      clip.appendChild(btn)
    }
    if (!inSpec) addBtn('in')
    if (!outSpec) addBtn('out')

    const startGrip = document.createElement('div')
    startGrip.className = 'grip'
    startGrip.style.left = '0'
    startGrip.title = 'Drag to change when this layer appears'
    const endGrip = document.createElement('div')
    endGrip.className = 'grip'
    endGrip.style.right = '0'
    endGrip.title = 'Drag to change when this layer disappears'
    clip.append(startGrip, endGrip)

    if (ambSpec) {
      const amb = document.createElement('div')
      amb.className = 'amb'
      amb.title = `Ambient: ${ambSpec.preset}, ${ambSpec.duration}ms cycle from ${ambSpec.delay}ms`
      clip.appendChild(amb)
    }

    startGrip.addEventListener('pointerdown', (e) => startClipDrag(e, el, sel, 'start'))
    endGrip.addEventListener('pointerdown', (e) => startClipDrag(e, el, sel, 'end'))
    clip.addEventListener('pointerdown', (e) => {
      if (e.target.classList.contains('grip')) return
      startClipDrag(e, el, sel, 'move')
    })

    track.appendChild(clip)

    // motion the ad's own stylesheet performs, drawn over the clip for reference
    const own = inheritedAnim(el)
    if (own && !inSpec && own.delay < viewDuration()) {
      // the ad's own animation can run far past the timeline (or forever) —
      // draw only the part that falls inside the view, or the bar stretches the
      // track and the whole panel grows a horizontal scrollbar
      const left = msToPx(own.delay)
      const ghost = document.createElement('div')
      ghost.className = 'bar ghost'
      ghost.style.left = left + 'px'
      ghost.style.width = Math.max(CAP_MIN_PX, Math.min(msToPxDelta(own.duration), contentWidth() - left)) + 'px'
      ghost.style.pointerEvents = 'none'
      ghost.textContent = own.name
      track.appendChild(ghost)
    }

    tracks.appendChild(track)
  })
  // the shaded tail: anything drawn into it is past the end of the ad, so a
  // bar that reaches the edge is on screen when the loop restarts
  const deadHeight = Math.max(tracks.scrollHeight, tracks.clientHeight)
  const tail = document.createElement('div')
  tail.className = 'tl-tail'
  tail.style.left = msToPx(timelineDuration()) + 'px'
  tail.style.width = (contentWidth() - msToPx(timelineDuration())) + 'px'
  tail.style.height = deadHeight + 'px'
  tracks.appendChild(tail)
  syncTimelineScroll(tracks)
  positionPlayhead()
}

/** Switch the left rail to one of its panes without duplicating the wiring. */
function showRailPane(name) {
  document.querySelector(`#rail-tabs .btn[data-pane="${name}"]`)?.click()
}

/**
 * Give a layer a default fade on the slot it lacks, then put the animation
 * picker in front of the user — the ＋ is a shortcut into choosing motion, not
 * a decision that a fade is what they wanted.
 */
function addAnimSlot(el, sel, slot) {
  if (el !== selectedEl) selectElement(el)
  const entry = entryFor(sel, true)
  const total = timelineDuration()
  const { startMs, endMs } = clipRange(entry, total)
  const preset = slot === 'in' ? 'fade-in' : 'fade-out'
  const duration = slot === 'in' ? 600 : 400
  entry[slot] = {
    preset,
    delay: slot === 'in' ? startMs : Math.max(0, endMs - duration),
    duration,
    ease: suggestedEase(preset) || (slot === 'in' ? 'ease-out' : 'ease-in'),
    opts: defaultsFor(preset),
  }
  rebuildLive()
  loadAnimFields()
  renderKnobs(slot)
  showRailPane('animations')
  previewSlot(slot)
}

// --- grouping ---------------------------------------------------------------

/** Every element the editor can address, deepest last. */
function allEditableEls() {
  const scene = sceneOf()
  return scene ? [...scene.querySelectorAll('*')].filter((el) => isEditable(el, editDoc())) : []
}

/**
 * Overrides are keyed by a positional selector, so any change to the tree
 * renames layers that never moved. Take the names before the surgery, take
 * them again after, and rewrite the state under the new names — otherwise a
 * group would silently drop the animation of every layer below it.
 */
function snapshotNames() {
  return allEditableEls().map((el) => [el, selectorFor(el)])
}

function renameState(snapshot) {
  const moved = new Map()
  for (const [el, before] of snapshot) {
    if (!el.isConnected) continue
    const after = selectorFor(el)
    if (after !== before) moved.set(before, after)
  }
  if (!moved.size) return
  const remap = (dict) => {
    const next = {}
    for (const [key, value] of Object.entries(dict)) next[moved.get(key) || key] = value
    return next
  }
  for (const bp of Object.keys(state.overrides)) state.overrides[bp] = remap(state.overrides[bp])
  state.text = remap(state.text)
  state.images = remap(state.images)
  for (const sel of [...hidden]) {
    if (moved.has(sel)) { hidden.delete(sel); hidden.add(moved.get(sel)) }
  }
}

const GROUP_CLASS = 'ob-group'

/**
 * Wrap the co-selected layers in one scene-sized box. The box covers the scene
 * exactly, so every child keeps the left/top it already had and the creative
 * does not shift by a pixel — the group is a handle for moving and animating
 * them together, not a re-layout.
 */
function groupSelection() {
  const scene = sceneOf()
  const members = [...multi].filter((el) => el.parentElement === scene && !isPart(el))
  if (members.length < 2) return
  members.sort((a, b) => [...scene.children].indexOf(a) - [...scene.children].indexOf(b))
  const before = snapshotNames()
  const doc = editDoc()
  const group = doc.createElement('div')
  group.className = GROUP_CLASS
  group.style.cssText = 'position:absolute;left:0;top:0;width:100%;height:100%'
  scene.insertBefore(group, members[0])
  for (const el of members) group.appendChild(el)
  renameState(before)
  const entry = entryFor(selectorFor(group), true)
  entry.zIndex = Math.max(...members.map((el) => effectiveZIndex(el) || 0), 0)
  multi = new Set([group])
  rebuildLive()
  selectElement(group)
  saveStatus.textContent = `Grouped ${members.length} layers.`
  saveStatus.className = 'ok'
}

/** The inverse: children go back to the scene, keeping their own timing. */
function ungroupSelection() {
  const el = selectedEl
  const scene = sceneOf()
  if (!el || el.parentElement !== scene) return
  const kids = [...el.children].filter((c) => isEditable(c, editDoc()))
  if (!kids.length) return
  const before = snapshotNames()
  const groupSel = selectorFor(el)
  const groupEntry = entryFor(groupSel) || {}
  // a group that was moved or animated hands that on: children are laid out
  // against it, so the offset has to survive the flattening
  const boxes = kids.map((kid) => boxFor(kid))
  for (const kid of kids) scene.insertBefore(kid, el)
  el.remove()
  renameState(before)
  kids.forEach((kid, i) => {
    const entry = entryFor(selectorFor(kid), true)
    entry.absolute = true
    if (entry.left == null) entry.left = round(boxes[i].leftPct)
    if (entry.top == null) entry.top = round(boxes[i].topPct)
    if (groupEntry.zIndex != null && entry.zIndex == null) entry.zIndex = groupEntry.zIndex
  })
  for (const bp of Object.keys(state.overrides)) delete state.overrides[bp][groupSel]
  delete state.text[groupSel]
  delete state.images[groupSel]
  hidden.delete(groupSel)
  multi = new Set(kids)
  rebuildLive()
  selectElement(kids[0])
  saveStatus.textContent = `Ungrouped ${kids.length} layers.`
  saveStatus.className = 'ok'
}

$('group-btn') && on($('group-btn'), 'click', groupSelection)
$('ungroup-btn') && on($('ungroup-btn'), 'click', ungroupSelection)

function clearAnim(sel, slot) {
  const entry = entryFor(sel)
  if (!entry || !entry[slot]) return
  delete entry[slot]
  if (selectedSelector === sel) $(`${slot}-preset`).value = 'none'
  rebuildLive()
}

const snap = (ms) => Math.max(0, Math.round(ms / 10) * 10)

/** Nothing useful is left of a bar shorter than this, so drags stop here. */
const MIN_CLIP_MS = 100
const MIN_ANIM_MS = 50

function startClipDrag(e, el, sel, mode) {
  e.preventDefault()
  e.stopPropagation()
  // selectElement() re-renders the whole track list, which would replace the
  // very grip this pointerdown landed on. Capture on #tl-tracks (a node that
  // survives the re-render) so the drag keeps receiving pointermove.
  if (el !== selectedEl) selectElement(el)
  const entry = entryFor(sel, true)
  const total = timelineDuration()
  const startX = e.clientX
  const range0 = clipRange(entry, total)
  const in0 = entry.in ? { ...entry.in } : null
  const out0 = entry.out ? { ...entry.out } : null
  const amb0 = entry.amb ? { ...entry.amb } : null
  // sliding the middle moves the layer as one piece — its on-screen window and
  // every animation keep their relative timing and stay inside the timeline
  const slots = [['in', in0], ['out', out0], ['amb', amb0]].filter(([, s0]) => s0)
  // only the on-screen window has to stay inside the timeline; animations ride
  // along and are clamped to 0 individually, so a layer whose entrance sits at
  // 0ms can still be dragged right, and one whose exit ends late can be dragged
  // left — clamping on the union of all of them locked the bar in place
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v))

  const move = (ev) => {
    const dMs = pxToMsDelta(ev.clientX - startX)
    if (mode === 'move') {
      const shift = snap(clamp(dMs, -range0.startMs, total - range0.endMs))
      entry.startMs = range0.startMs + shift
      entry.endMs = range0.endMs + shift
      for (const [slot, s0] of slots) entry[slot].delay = Math.max(0, s0.delay + shift)
    } else if (mode === 'start') {
      entry.startMs = snap(clamp(range0.startMs + dMs, 0, range0.endMs - MIN_CLIP_MS))
      entry.endMs = range0.endMs
      // an entrance belongs at the moment the layer appears: drag the reveal
      // and the entrance follows, so the layer is never revealed by a hard cut
      // and then animated in a second later
      if (in0) entry.in.delay = Math.max(0, entry.startMs)
    } else if (mode === 'end') {
      entry.startMs = range0.startMs
      entry.endMs = snap(clamp(range0.endMs + dMs, range0.startMs + MIN_CLIP_MS, total))
      // same at the tail: the exit lands on the end, so the layer animates out
      // instead of popping when the visibility cut arrives
      if (out0) entry.out.delay = Math.max(0, entry.endMs - out0.duration)
    } else if (mode === 'in-start' && in0) {
      entry.in.delay = snap(clamp(in0.delay + dMs, 0, range0.endMs - MIN_ANIM_MS))
      // the layer's on-screen window starts exactly when its entrance does —
      // dragging the cap later used to leave the bar's start behind, opening
      // a dead gap between "revealed" and "animating in"
      entry.startMs = entry.in.delay
    } else if (mode === 'in-length' && in0) {
      entry.in.duration = Math.max(MIN_ANIM_MS, snap(in0.duration + dMs))
    } else if (mode === 'out-start' && out0) {
      entry.out.delay = snap(clamp(out0.delay + dMs, range0.startMs, total - MIN_ANIM_MS))
      // the layer's on-screen window ends exactly when its exit finishes —
      // dragging the cap used to leave the bar's end behind in one direction,
      // opening a dead gap between "already gone" and "still on screen"
      entry.endMs = Math.min(total, entry.out.delay + out0.duration)
    } else if (mode === 'out-length' && out0) {
      entry.out.duration = Math.max(MIN_ANIM_MS, snap(out0.duration + dMs))
      entry.endMs = Math.min(total, entry.out.delay + entry.out.duration)
    }
    if (selectedSelector === sel) loadAnimFields()
    // the drag is captured on #tl-tracks, not on the clip, so redrawing the
    // clips mid-drag is safe — the bar tracks the pointer in real time. One
    // redraw per frame, though: rebuilding every track on every pointermove
    // made the bar lag behind the cursor.
    if (!redrawQueued) {
      redrawQueued = true
      requestAnimationFrame(() => {
        redrawQueued = false
        updateLiveCss()
        renderTimeline()
      })
    }
  }
  let redrawQueued = false
  trackPointer(e, move, () => rebuildLive(), tracks)
}

function loadAnimFields() {
  const entry = entryFor(selectedSelector) || {}
  for (const slot of ['in', 'out', 'amb']) {
    const spec = entry[slot]
    $(`${slot}-preset`).value = spec?.preset || 'none'
    if (spec) {
      $(`${slot}-delay`).value = spec.delay
      $(`${slot}-duration`).value = spec.duration
    }
  }
}

function frameAnimations() {
  const doc = editDoc()
  if (!doc || !doc.getAnimations) return []
  return doc.getAnimations()
}

function positionPlayhead() {
  const offset = tracks.getBoundingClientRect().left - $('tl-right').getBoundingClientRect().left
  const x = msToPx(authoredTime(cursor)) - tracks.scrollLeft
  playhead.style.left = offset + x + 'px'
  playhead.style.display = x < 0 || x > tracks.clientWidth ? 'none' : 'block'
  const end = loopEndMs()
  if (end) {
    const lx = msToPx(end) - tracks.scrollLeft
    loopMark.style.left = offset + lx + 'px'
    loopMark.style.display = lx < 0 || lx > tracks.clientWidth ? 'none' : 'block'
  } else {
    loopMark.style.display = 'none'
  }
  const passes = loopPasses()
  const total = timelineDuration()
  const pass = loopEndMs() ? Math.min(passes, Math.floor(cursor / total) + 1) : 0
  tlTime.textContent = (authoredTime(cursor) / 1000).toFixed(2) + ' s'
    + (loopEndMs() ? ` · pass ${pass}/${passes}` : '')
}

function seek(ms) {
  cursor = Math.max(0, Math.min(previewLength(), ms))
  for (const surface of allSurfaces()) {
    const doc = surface.frame.contentDocument
    if (!doc?.getAnimations) continue
    for (const anim of doc.getAnimations()) {
      try { anim.pause(); anim.currentTime = cursor } catch {}
    }
  }
  positionPlayhead()
  requestAnimationFrame(syncSelectionOutline)
}

/** Where the creative sits still: after every entrance, before any exit. This
 *  is the frame you want to design against, so it is where a load lands. */
function settleTime() {
  let latestIn = 0
  let earliestOut = Infinity
  for (const bucket of Object.values(state.overrides)) {
    for (const entry of Object.values(bucket)) {
      if (entry.in) latestIn = Math.max(latestIn, entry.in.delay + entry.in.duration)
      if (entry.out) earliestOut = Math.min(earliestOut, entry.out.delay)
    }
  }
  for (const el of sceneLayerElements()) {
    const own = inheritedAnim(el)
    if (own) latestIn = Math.max(latestIn, own.delay + own.duration)
  }
  if (!latestIn) latestIn = 1200
  return Math.min(latestIn, earliestOut === Infinity ? latestIn : Math.max(0, earliestOut - 50), timelineDuration())
}

/**
 * The loop mark splits the timeline in two: the body left of it repeats, the
 * outro right of it plays once after the last pass and is the frame the ad
 * comes to rest on. Both halves are authored as a single pass — the export
 * expands the repeats, so what you edit stays one screenful.
 */
function loopEndMs() {
  return Math.min(state.timeline.loopEnd || 0, timelineDuration())
}

/** "max" in the picker means as many passes as Google's 30s motion cap allows.
 *  Each pass plays the full timeline — the loop mark is where the ad settles,
 *  not a cut point, so a pass never stops short of it. */
function loopPasses() {
  if (!loopEndMs()) return 1
  const total = timelineDuration()
  const chosen = parseInt($('tl-loop-count').value, 10)
  const fits = Math.max(1, Math.floor(MOTION_CAP_MS / total))
  return chosen > 0 ? Math.min(chosen, fits) : fits
}

/** Real playback length once the full timeline has been repeated. */
function previewLength() {
  return timelineDuration() * loopPasses()
}

/** Where a real playback time lands on the authored timeline. */
function authoredTime(t) {
  if (!loopEndMs()) return t
  return t % timelineDuration()
}

function play() {
  playing = true
  playFrom = cursor >= previewLength() ? 0 : cursor
  playStartedAt = performance.now()
  $('tl-play').innerHTML = ICONS.pause
  // the transform box's handles are for editing a still frame — during
  // playback they just sit on top of the animation, occluding it
  if (selBox) selBox.style.display = 'none'
  for (const surface of allSurfaces()) {
    const doc = surface.frame.contentDocument
    if (!doc?.getAnimations) continue
    for (const anim of doc.getAnimations()) {
      try { anim.currentTime = playFrom; anim.play() } catch {}
    }
  }
  requestAnimationFrame(tick)
}

function pause() {
  playing = false
  $('tl-play').innerHTML = ICONS.play
  if (selBox) selBox.style.display = ''
  for (const surface of allSurfaces()) {
    const doc = surface.frame.contentDocument
    if (!doc?.getAnimations) continue
    for (const anim of doc.getAnimations()) { try { anim.pause() } catch {} }
  }
  syncSelectionOutline()
}

function tick(now) {
  if (!playing) return
  cursor = playFrom + (now - playStartedAt)
  // the emitted CSS already carries the repeated passes, so playback is one
  // straight run over the expanded length — nothing to rewind mid-flight
  if (cursor >= previewLength()) {
    cursor = previewLength()
    positionPlayhead()
    pause()
    return
  }
  positionPlayhead()
  requestAnimationFrame(tick)
}

// the transport buttons ship empty in the markup — fill them from the icon set
$('tl-play').innerHTML = ICONS.play
$('tl-stop').innerHTML = ICONS.stop
$('tl-settle').innerHTML = ICONS.settle
$('tl-zoom-in').innerHTML = ICONS.zoomIn
$('tl-zoom-out').innerHTML = ICONS.zoomOut
$('tl-zoom-fit').innerHTML = ICONS.fit
$('tl-loop').innerHTML = ICONS.loop

function syncLoopUi() {
  const on = loopEndMs() > 0
  $('tl-loop').classList.toggle('active', on)
  $('tl-loop').title = on
    ? 'Remove the loop mark'
    : 'Add a loop mark — everything before it repeats, everything after it plays once at the end'
  $('tl-loop-count').disabled = !on
  const over = previewLength() > MOTION_CAP_MS
  saveStatus.classList.toggle('bad', over)
  if (over) saveStatus.textContent = `Motion runs ${(previewLength() / 1000).toFixed(1)}s — over Google's 30s cap.`
}

on($('tl-loop'), 'click', () => {
  // a fresh mark lands at the settled frame: the loop body is the part of the
  // ad that has already played itself in, which is what you want repeating
  state.timeline.loopEnd = loopEndMs() ? 0 : Math.max(500, Math.round(timelineDuration() * 0.6))
  state.timeline.loops = parseInt($('tl-loop-count').value, 10) || 0
  rememberActiveTimeline()
  syncLoopUi()
  rebuildLive()
})

on($('tl-loop-count'), 'change', () => {
  state.timeline.loops = parseInt($('tl-loop-count').value, 10) || 0
  rememberActiveTimeline()
  syncLoopUi()
  rebuildLive()
})

on(loopMark, 'pointerdown', (e) => {
  e.preventDefault()
  const move = (ev) => {
    const ms = pxToMs(ev.clientX - tracks.getBoundingClientRect().left + tracks.scrollLeft)
    state.timeline.loopEnd = Math.max(500, Math.min(timelineDuration(), snap(ms)))
    rememberActiveTimeline()
    positionPlayhead()
    renderTimeline()
    updateLiveCss()
  }
  trackPointer(e, move, () => { syncLoopUi(); rebuildLive() }, loopMark)
})

on($('tl-play'), 'click', () => (playing ? pause() : play()))
on($('tl-stop'), 'click', () => { pause(); seek(0) })
on($('tl-settle'), 'click', () => { pause(); seek(settleTime()) })
on(ruler, 'mousedown', (e) => {
  pause()
  seek(pxToMs(e.clientX - ruler.getBoundingClientRect().left + tracks.scrollLeft))
})
on(tracks, 'scroll', () => {
  syncTimelineScroll(tracks)
  syncRulerScroll()
  positionPlayhead()
})
on($('tl-zoom-in'), 'click', () => setZoom(zoom * 1.5))
on($('tl-zoom-out'), 'click', () => setZoom(zoom / 1.5))
function fitTimeline() {
  // setZoom() preserves the point under the cursor for normal zooming. Fit is
  // different: it must also clear any old horizontal scroll, even when the
  // zoom factor is already 1.
  zoom = 1
  renderTimeline()
  tracks.scrollLeft = 0
  syncRulerScroll()
  positionPlayhead()
}

on($('tl-zoom-fit'), 'click', fitTimeline)
on(window, 'resize', fitBoardLayout)
// ctrl/cmd + wheel over the tracks zooms, like every other timeline
on(tracks, 'wheel', (e) => {
  if (!e.ctrlKey && !e.metaKey) return
  e.preventDefault()
  setZoom(zoom * (e.deltaY < 0 ? 1.15 : 1 / 1.15))
}, { passive: false })
on(window, 'resize', renderTimeline)
on(layersList, 'scroll', () => syncTimelineScroll(layersList))

// --- left rail: templates + assets ------------------------------------------

const assetGrid = $('asset-grid')
const templateList = $('template-list')

function adDir() {
  return dirname(adPathInput.value.trim())
}

document.querySelectorAll('#rail-tabs .btn').forEach((btn) => {
  on(btn, 'click', () => {
    document.querySelectorAll('#rail-tabs .btn').forEach((b) => b.classList.toggle('active', b === btn))
    $('templates-pane').style.display = btn.dataset.pane === 'templates' ? 'flex' : 'none'
    $('assets-pane').style.display = btn.dataset.pane === 'assets' ? 'flex' : 'none'
    $('animations-pane').style.display = btn.dataset.pane === 'animations' ? 'flex' : 'none'
    if (btn.dataset.pane === 'animations') renderAnimationsPane()
  })
})

// --- left rail: animations ---------------------------------------------------

const animSections = $('anim-sections')
const ANIM_GROUPS = [
  { dir: 'in', slot: 'in', title: 'Entrance', fallbackDuration: 600 },
  { dir: 'out', slot: 'out', title: 'Exit', fallbackDuration: 400 },
  { dir: 'amb', slot: 'amb', title: 'Ambient (loops while on screen)', fallbackDuration: 4000 },
]

function renderAnimationsPane() {
  $('anim-pane-hint').style.display = selectedEl ? 'none' : 'block'
  const activeEntry = selectedSelector ? entryFor(selectedSelector) || {} : {}
  animSections.innerHTML = ''
  for (const group of ANIM_GROUPS) {
    const section = document.createElement('div')
    section.className = 'anim-section'
    section.innerHTML = `<h3>${group.title}</h3>`
    const grid = document.createElement('div')
    grid.className = 'anim-grid'
    for (const p of presetsFor(group.dir)) {
      const card = document.createElement('div')
      const isActive = activeEntry[group.slot]?.preset === p.name
      card.className = 'anim-card' + (isActive ? ' active' : '') + (selectedEl ? '' : ' disabled')
      card.textContent = p.label
      card.title = selectedEl ? `Click to set the ${group.title} to "${p.label}" — hover to preview it.` : 'Select a layer first.'
      if (selectedEl) {
        card.addEventListener('click', () => applyAnimCard(group.slot, p.name))
        card.addEventListener('mouseenter', () => playCardPreview(group.slot, p.name, group.fallbackDuration))
        card.addEventListener('mouseleave', stopCardPreview)
      }
      grid.appendChild(card)
    }
    section.appendChild(grid)
    animSections.appendChild(section)
  }
}

function applyAnimCard(slot, preset) {
  if (!selectedEl) return
  const select = $(`${slot}-preset`)
  select.value = preset
  select.dispatchEvent(new Event('change'))
  renderAnimationsPane()
}

let previewKfTag = null
function playCardPreview(slot, preset, fallbackDuration) {
  if (!selectedEl) return
  const doc = editDoc()
  if (!doc) return
  const body = keyframeBody(preset, defaultsFor(preset))
  if (!body) return
  if (!previewKfTag || previewKfTag.ownerDocument !== doc) {
    previewKfTag = doc.createElement('style')
    previewKfTag.id = 'ob-preview-kf'
    doc.head.appendChild(previewKfTag)
  }
  previewKfTag.textContent = `@keyframes ob-preview { ${body} }`
  const existing = entryFor(selectedSelector)?.[slot]
  const duration = existing?.preset === preset ? existing.duration : fallbackDuration
  const ease = suggestedEase(preset) || (slot === 'amb' ? 'ease-in-out' : slot === 'out' ? 'ease-in' : 'ease-out')
  const iterations = slot === 'amb' ? 'infinite alternate' : '1'
  selectedEl.style.setProperty('animation', 'none')
  void selectedEl.offsetWidth // eslint-disable-line no-unused-expressions -- force reflow so the animation restarts from frame 0
  selectedEl.style.setProperty('animation', `ob-preview ${duration}ms ${ease} ${iterations} both`)
}

function stopCardPreview() {
  if (selectedEl) selectedEl.style.removeProperty('animation')
}

async function refreshTemplates() {
  try {
    const json = WEB_MODE
      ? await staticManifest()
      : await (await fetch('/api/templates')).json()
    if (!json.ok) throw new Error(json.error)
    templateList.innerHTML = ''
    for (const tpl of json.templates) {
      const card = document.createElement('div')
      card.className = 'template'
      card.innerHTML = `
        <div class="tpl-thumb"><iframe src="${staticPath(tpl.preview)}" scrolling="no" tabindex="-1"></iframe></div>
        <div class="tpl-name">${tpl.label}</div>
        <div class="tpl-desc">${tpl.description}</div>
        <div class="tpl-sizes">${tpl.sizes.join(' · ')} · ${(tpl.bytes / 1024).toFixed(1)} KB</div>
        <div class="row" style="padding:0;margin-top:6px">
          <button class="btn small primary" data-act="new">Use template</button>
          <button class="btn small" data-act="open">Preview</button>
        </div>`
      card.querySelector('[data-act="new"]').addEventListener('click', () => newAdFrom(tpl))
      card.querySelector('[data-act="open"]').addEventListener('click', () => {
        adPathInput.value = tpl.preview
        load(tpl.preview)
        saveStatus.textContent = 'Previewing the template itself — "Use template" first if you mean to edit a copy.'
        saveStatus.className = ''
      })
      templateList.appendChild(card)
    }
  } catch (err) {
    templateList.innerHTML = `<div class="hint" style="padding:0;color:var(--bad)">${err.message}</div>`
  }
}

// --- new blank project -------------------------------------------------------

const COMMON_SIZES = [[300, 250], [336, 280], [320, 50], [728, 90], [300, 600], [160, 600], [250, 250], [970, 250], [300, 1050]]

/** Checkbox picker for which resolutions a brand-new project should ship.
 *  Reuses the shared confirm modal's DOM but with a real checkbox list in
 *  the body instead of confirmDialog()'s plain text. */
function sizePickerDialog() {
  return new Promise((resolve) => {
    modalTitle.textContent = 'New blank project'
    modalBody.innerHTML = ''
    const hint = document.createElement('div')
    hint.className = 'hint'
    hint.style.cssText = 'padding:0 0 8px;text-align:left'
    hint.textContent = 'Which sizes should this project ship? 300×250 is the starting canvas and always included.'
    modalBody.appendChild(hint)
    const list = document.createElement('div')
    list.style.cssText = 'display:flex;flex-direction:column;gap:6px;text-align:left'
    const boxes = []
    for (const [w, h] of COMMON_SIZES) {
      const key = `${w}x${h}`
      const row = document.createElement('label')
      row.style.cssText = 'display:flex;align-items:center;gap:8px;cursor:pointer'
      const cb = document.createElement('input')
      cb.type = 'checkbox'
      cb.checked = key === '300x250' || COMMON_SIZES.slice(0, 5).some(([dw, dh]) => `${dw}x${dh}` === key)
      if (key === '300x250') cb.disabled = true
      row.appendChild(cb)
      row.append(key)
      list.appendChild(row)
      boxes.push({ w, h, cb })
    }
    modalBody.appendChild(list)
    modalConfirm.textContent = 'Create'
    modalOverlay.hidden = false
    modalConfirm.focus()

    const close = (result) => {
      modalOverlay.hidden = true
      modalBody.innerHTML = ''
      modalBody.appendChild(document.createTextNode('')) // restore <p>-like emptiness for confirmDialog reuse
      modalConfirm.removeEventListener('click', onConfirm)
      modalCancel.removeEventListener('click', onCancel)
      modalOverlay.removeEventListener('click', onOverlay)
      document.removeEventListener('keydown', onKey)
      resolve(result)
    }
    const onConfirm = () => close(boxes.filter((b) => b.cb.checked).map((b) => ({ w: b.w, h: b.h })))
    const onCancel = () => close(null)
    const onOverlay = (e) => { if (e.target === modalOverlay) close(null) }
    const onKey = (e) => { if (e.key === 'Escape') close(null) }
    modalConfirm.addEventListener('click', onConfirm)
    modalCancel.addEventListener('click', onCancel)
    modalOverlay.addEventListener('click', onOverlay)
    document.addEventListener('keydown', onKey)
  })
}

/** Resolves once the iframe's *next* navigation finishes — must be created
 *  before triggering the load, since it's a one-shot listener on the DOM
 *  'load' event, not a poll of document content (polling ad.size raced: the
 *  previously-open document can declare the same size as the one about to
 *  load, so content-based checks can pass against stale DOM). */
function waitForFrameLoad() {
  return new Promise((resolve) => frame.addEventListener('load', resolve, { once: true }))
}

async function newBlankProject() {
  const name = prompt('New blank project — folder name under ads/:', 'new-ad-1')
  if (!name) return
  const sizes = await sizePickerDialog()
  if (!sizes || !sizes.length) return
  if (WEB_MODE) {
    try {
      const catalog = await staticManifest()
      const blank = catalog.templates.find((tpl) => tpl.name === 'blank')
      if (!blank) throw new Error('The blank template is missing from this build')
      const created = await copyTemplateToWeb(blank, name)
      adPathInput.value = created.entry
      const entryLoaded = waitForFrameLoad()
      load(created.entry)
      await entryLoaded
      state.sizes = sizes.map(({ w, h }) => ({ w, h }))
      renderSizes()
      for (const size of sizes) {
        if (size.w === 300 && size.h === 250) continue
        const sizeLoaded = waitForFrameLoad()
        await createSizeFile(size)
        await sizeLoaded
      }
      renderSizes()
      saveStatus.textContent = `Created ${created.dir} — saved in this browser`
      saveStatus.className = 'ok'
      document.querySelector('#rail-tabs .btn[data-pane="assets"]').click()
    } catch (err) {
      saveStatus.textContent = 'Could not create: ' + err.message
      saveStatus.className = 'bad'
    }
    return
  }
  const res = await fetch('/api/new-ad', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ template: 'blank', name }),
  })
  const json = await res.json()
  if (!json.ok) {
    saveStatus.textContent = 'Could not create: ' + json.error
    saveStatus.className = 'bad'
    return
  }
  adPathInput.value = json.entry
  const entryLoaded = waitForFrameLoad()
  load(json.entry)
  await entryLoaded
  state.sizes = sizes.map(({ w, h }) => ({ w, h }))
  renderSizes()
  for (const size of sizes) {
    if (size.w === 300 && size.h === 250) continue
    const sizeLoaded = waitForFrameLoad()
    await createSizeFile(size)
    await sizeLoaded
  }
  renderSizes()
  saveStatus.textContent = `Created ${json.dir} with ${sizes.length} size${sizes.length > 1 ? 's' : ''}`
  saveStatus.className = 'ok'
  document.querySelector('#rail-tabs .btn[data-pane="assets"]').click()
}

async function newAdFrom(tpl) {
  const name = prompt(`New creative from "${tpl.label}" — folder name under ads/:`, tpl.name + '-1')
  if (!name) return
  if (WEB_MODE) {
    try {
      const created = await copyTemplateToWeb(tpl, name)
      adPathInput.value = created.entry
      load(created.entry)
      saveStatus.textContent = `Created ${created.dir} — saved in this browser`
      saveStatus.className = 'ok'
      document.querySelector('#rail-tabs .btn[data-pane="assets"]').click()
    } catch (err) {
      saveStatus.textContent = 'Could not create: ' + err.message
      saveStatus.className = 'bad'
    }
    return
  }
  const res = await fetch('/api/new-ad', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ template: tpl.name, name }),
  })
  const json = await res.json()
  if (!json.ok) {
    saveStatus.textContent = 'Could not create: ' + json.error
    saveStatus.className = 'bad'
    return
  }
  adPathInput.value = json.entry
  load(json.entry)
  saveStatus.textContent = 'Created ' + json.dir
  saveStatus.className = 'ok'
  document.querySelector('#rail-tabs .btn[data-pane="assets"]').click()
}

async function refreshAssets() {
  try {
    let json
    if (WEB_MODE) {
      let assets = await webAssets(adDir())
      if (!assets.length && adDir().startsWith('/templates/')) {
        const catalog = await staticManifest()
        const templateName = adDir().split('/')[2]
        const tpl = catalog.templates.find((item) => item.name === templateName)
        assets = (tpl?.assets || []).map((asset) => ({
          ...asset,
          url: staticPath(`/templates/${templateName}/${asset.path}`),
        }))
      }
      json = { ok: true, assets }
    } else {
      json = await (await fetch('/api/assets?dir=' + encodeURIComponent(adDir()))).json()
    }
    if (!json.ok) throw new Error(json.error)
    assetGrid.innerHTML = ''
    for (const asset of json.assets) {
      const card = document.createElement('div')
      card.className = 'asset' + (asset.bytes > 60 * 1024 ? ' heavy' : '')
      const isVideo = /\.(mp4|webm)$/i.test(asset.path)
      const isImage = /\.(png|jpe?g|webp|gif|svg|avif)$/i.test(asset.path)
      const preview = isVideo ? `<video src="${asset.url}" muted></video>`
        : isImage ? `<img src="${asset.url}" alt="">`
        : `<div class="asset-file-ico">${asset.path.split('.').pop().toUpperCase()}</div>`
      card.innerHTML = `${preview}
        <div class="meta" title="${asset.path}">${asset.path} · ${(asset.bytes / 1024).toFixed(1)} KB</div>`
      card.addEventListener('click', () => applyAsset(asset))
      // dragging one onto the canvas either fills the image layer it lands on
      // or drops a new one where the pointer let go
      card.draggable = true
      card.addEventListener('dragstart', (e) => {
        e.dataTransfer.effectAllowed = 'copy'
        e.dataTransfer.setData('application/x-ob-asset', JSON.stringify(asset))
        e.dataTransfer.setData('text/plain', relativeTo(adDir(), asset.url))
      })
      assetGrid.appendChild(card)
    }
    if (!json.assets.length) assetGrid.innerHTML = '<div class="hint" style="padding:0">No image files in this ad folder yet.</div>'
  } catch (err) {
    assetGrid.innerHTML = `<div class="hint" style="padding:0;color:var(--bad)">${err.message}</div>`
  }
}

function applyAsset(asset) {
  if (!selectedEl || selectedEl.tagName !== 'IMG') {
    saveStatus.textContent = 'Select an image layer first (or ＋ Image), then click an asset.'
    saveStatus.className = 'bad'
    return
  }
  $('img-src').value = relativeTo(adDir(), asset.url)
  $('img-src').dispatchEvent(new Event('change', { bubbles: true }))
}

// --- dropping an asset onto the canvas --------------------------------------

/** Where a drop landed, in percent of the scene. */
function dropPoint(e) {
  const doc = editDoc()
  const scene = sceneOf(doc)
  if (!scene) return null
  const hitRect = editHitLayer().getBoundingClientRect()
  const sceneRect = scene.getBoundingClientRect() // iframe coordinates
  const scale = editSurface.scale || 1
  const x = (e.clientX - hitRect.left) / scale - sceneRect.left
  const y = (e.clientY - hitRect.top) / scale - sceneRect.top
  return { xPct: (x / sceneRect.width) * 100, yPct: (y / sceneRect.height) * 100 }
}

function setImageSrc(el, relSrc) {
  selectElement(el)
  state.images[selectedSelector] = relSrc
  el.src = relSrc
  $('img-src').value = relSrc
  rebuildLive()
}

/** Fill the image layer under the pointer, or drop a new one there. */
function placeAsset(relSrc, e) {
  const under = layerFor(elementAt(e), true)
  if (under && under.tagName === 'IMG') {
    setImageSrc(under, relSrc)
    saveStatus.textContent = 'Replaced the image on ' + labelFor(under)
    saveStatus.className = 'ok'
    return
  }
  addElement('image', dropPoint(e))
  if (selectedEl && selectedEl.tagName === 'IMG') setImageSrc(selectedEl, relSrc)
  saveStatus.textContent = 'Dropped ' + relSrc + ' — drag it to place, handles to resize.'
  saveStatus.className = 'ok'
}

async function uploadFile(file) {
  if (WEB_MODE) {
    if (adDir().startsWith('/templates/')) return { ok: false, error: 'Use "Use template" to create an editable browser copy first.' }
    const safeName = file.name.replace(/[^a-zA-Z0-9._-]+/g, '-')
    const path = adDir() + '/assets/' + safeName
    const content = await fileToDataUrl(file)
    await putWebFile(path, content, { bytes: file.size, mime: file.type })
    return { ok: true, path }
  }
  const buf = new Uint8Array(await file.arrayBuffer())
  let bin = ''
  for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000))
  const res = await fetch('/api/upload', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ path: adDir() + '/assets/' + file.name, dataBase64: btoa(bin) }),
  })
  return res.json()
}

const hasAsset = (e) => [...(e.dataTransfer?.types || [])].some((t) => t === 'application/x-ob-asset' || t === 'Files')

function wireAssetDrop(surface) {
  const hit = surface.hitLayer
  for (const type of ['dragenter', 'dragover']) {
    on(hit, type, (e) => {
      if (!hasAsset(e)) return
      e.preventDefault()
      e.dataTransfer.dropEffect = 'copy'
      hit.classList.add('drop')
    })
  }
  on(hit, 'dragleave', (e) => {
    if (e.target === hit) hit.classList.remove('drop')
  })
  on(hit, 'drop', async (e) => {
    if (!hasAsset(e)) return
    e.preventDefault()
    editSurface = surface
    hit.classList.remove('drop')
    const raw = e.dataTransfer.getData('application/x-ob-asset')
    if (raw) {
      const asset = JSON.parse(raw)
      placeAsset(relativeTo(adDir(), asset.url), e)
      return
    }
    // a file dragged in from the desktop: land it in the ad's assets/ first
    const files = [...(e.dataTransfer.files || [])].filter((f) => /^(image|video)\//.test(f.type))
    if (!files.length) return
    const point = { clientX: e.clientX, clientY: e.clientY, altKey: false }
    saveStatus.textContent = `Uploading ${files.length} file${files.length === 1 ? '' : 's'}…`
    saveStatus.className = ''
    let first = null
    for (const file of files) {
      const json = await uploadFile(file)
      if (!json.ok) { saveStatus.textContent = 'Upload failed: ' + json.error; saveStatus.className = 'bad'; return }
      first = first || relativeTo(adDir(), json.path)
    }
    refreshAssets()
    refreshBudget()
    if (first) placeAsset(first, point)
  })
}

// dropping files straight onto the rail — no need to land them on the canvas
// first; useful for text/data files that have no layer to replace anyway
const assetsPane = $('assets-pane')
for (const type of ['dragenter', 'dragover']) {
  on(assetsPane, type, (e) => {
    if (![...(e.dataTransfer?.types || [])].includes('Files')) return
    e.preventDefault()
    e.dataTransfer.dropEffect = 'copy'
    assetsPane.classList.add('drop')
  })
}
on(assetsPane, 'dragleave', (e) => {
  if (e.target === assetsPane) assetsPane.classList.remove('drop')
})
on(assetsPane, 'drop', async (e) => {
  if (![...(e.dataTransfer?.types || [])].includes('Files')) return
  e.preventDefault()
  assetsPane.classList.remove('drop')
  const files = [...(e.dataTransfer.files || [])].filter((f) => /^(image|video|text)\//.test(f.type) || /\.(txt|csv|json)$/i.test(f.name))
  if (!files.length) return
  saveStatus.textContent = `Uploading ${files.length} file${files.length === 1 ? '' : 's'}…`
  saveStatus.className = ''
  for (const file of files) {
    const json = await uploadFile(file)
    if (!json.ok) { saveStatus.textContent = 'Upload failed: ' + json.error; saveStatus.className = 'bad'; return }
  }
  saveStatus.textContent = `Uploaded ${files.length} file${files.length === 1 ? '' : 's'}`
  saveStatus.className = 'ok'
  refreshAssets()
  refreshBudget()
})

on($('asset-refresh-btn'), 'click', refreshAssets)
on($('asset-upload-btn'), 'click', () => $('asset-file-input').click())
on($('asset-file-input'), 'change', async () => {
  const file = $('asset-file-input').files[0]
  if (!file) return
  const json = await uploadFile(file)
  saveStatus.textContent = json.ok ? 'Uploaded ' + json.path : 'Upload failed: ' + json.error
  saveStatus.className = json.ok ? 'ok' : 'bad'
  $('asset-file-input').value = ''
  refreshAssets()
  refreshBudget()
})

// --- budget ring ------------------------------------------------------------

const budgetRing = $('budget-ring')

function limitBytes() {
  return Math.max(1, (parseFloat($('budget-limit').value) || 150) * 1024)
}

let lastBudget = null

async function refreshBudget() {
  try {
    let json
    if (WEB_MODE) {
      if (adDir().startsWith('/templates/')) {
        const catalog = await staticManifest()
        const templateName = adDir().split('/')[2]
        const tpl = catalog.templates.find((item) => item.name === templateName)
        const files = (tpl?.fileBytes || []).map((file) => ({ path: file.rel, bytes: file.bytes }))
        const total = files.reduce((sum, file) => sum + file.bytes, 0)
        json = { ok: true, total, limit: limitBytes(), pct: (total / limitBytes()) * 100, fileCount: files.length, files, excluded: [] }
      } else {
        json = await webBudget(adDir(), limitBytes())
      }
    } else {
      json = await (await fetch(`/api/budget?dir=${encodeURIComponent(adDir())}&limit=${limitBytes()}`)).json()
    }
    if (!json.ok) throw new Error(json.error)
    lastBudget = json
    const pct = Math.min(100, json.pct)
    const circumference = 97.4
    budgetRing.querySelector('.fill').style.strokeDashoffset = circumference * (1 - pct / 100)
    $('budget-pct').textContent = Math.round(json.pct) + '%'
    budgetRing.className = json.total > json.limit ? 'bad' : json.pct > 80 ? 'warn' : ''
    budgetRing.title = `${(json.total / 1024).toFixed(1)} of ${(json.limit / 1024).toFixed(0)} KB — ${json.fileCount} files would ship`
    $('budget-detail').textContent = `${(json.total / 1024).toFixed(1)} / ${(json.limit / 1024).toFixed(0)} KB\n\n`
      + json.files.slice(0, 8).map((f) => `${(f.bytes / 1024).toFixed(1).padStart(7)} KB  ${f.path}`).join('\n')
      + (json.excluded.length ? `\n\nnot shipped: ${json.excluded.join(', ')}` : '')
  } catch (err) {
    $('budget-pct').textContent = '!'
    $('budget-detail').textContent = String(err.message)
  }
}

function togglePopover(el, others = []) {
  for (const other of others) other.hidden = true
  el.hidden = !el.hidden
}

on(budgetRing, 'click', () => {
  togglePopover($('budget-pop'), [$('load-menu')])
  if (!$('budget-pop').hidden) refreshBudget()
})

on($('budget-limit'), 'change', () => {
  localStorage.setItem('ob-budget-kb', $('budget-limit').value)
  refreshBudget()
})
const savedLimit = localStorage.getItem('ob-budget-kb')
if (savedLimit) $('budget-limit').value = savedLimit

// --- load menu (replaces the old path box) ----------------------------------

const loadMenu = $('load-menu')

on($('load-btn'), 'click', async () => {
  togglePopover(loadMenu, [$('budget-pop')])
  if (loadMenu.hidden) return
  loadMenu.innerHTML = '<div class="pop-head">Loading…</div>'
  try {
    const json = WEB_MODE
      ? { ok: true, ads: await listWebAds() }
      : await (await fetch('/api/ads')).json()
    loadMenu.innerHTML = ''
    const blankBtn = document.createElement('button')
    blankBtn.className = 'ad-item'
    blankBtn.textContent = '+ New blank project'
    blankBtn.addEventListener('click', () => {
      loadMenu.hidden = true
      newBlankProject()
    })
    loadMenu.appendChild(blankBtn)
    const creativesHead = document.createElement('div')
    creativesHead.className = 'pop-head'
    creativesHead.textContent = 'Creatives in ads/'
    loadMenu.appendChild(creativesHead)
    for (const ad of json.ads) {
      const entry = ad.sizes.slice().sort()[0]
      const btn = document.createElement('button')
      btn.className = 'ad-item'
      btn.innerHTML = `${ad.dir.replace('/ads/', '')}<small>${ad.sizes.join(' · ')} — ${(ad.bytes / 1024).toFixed(1)} KB</small>`
      btn.addEventListener('click', () => {
        loadMenu.hidden = true
        adPathInput.value = ad.dir + '/' + entry
        state.sizes = null // let the new creative seed its own size list
        load(adPathInput.value)
      })
      loadMenu.appendChild(btn)
    }
    const head = document.createElement('div')
    head.className = 'pop-head'
    head.textContent = 'Or start from a template'
    loadMenu.appendChild(head)
    const tplBtn = document.createElement('button')
    tplBtn.className = 'ad-item'
    tplBtn.textContent = 'Open the Templates rail →'
    tplBtn.addEventListener('click', () => {
      loadMenu.hidden = true
      document.querySelector('#rail-tabs .btn[data-pane="templates"]').click()
    })
    loadMenu.appendChild(tplBtn)
  } catch (err) {
    loadMenu.innerHTML = `<div class="pop-head" style="color:var(--bad)">${err.message}</div>`
  }
})

on(document, 'click', (e) => {
  if (!e.target.closest('.menu-anchor')) {
    loadMenu.hidden = true
    $('budget-pop').hidden = true
  }
})

/** Which sizes this creative has real files for, keyed "300x250". */
async function refreshSizeFiles() {
  filesBySize = new Map()
  if (WEB_MODE) {
    try {
      const stored = await listWebFiles(adDir())
      for (const f of stored) {
        const m = f.path.match(/(?:^|\/)(\d{2,4})x(\d{2,4})\.html?$/i)
        if (m) filesBySize.set(`${m[1]}x${m[2]}`, f.path)
      }
      if (!stored.length && adDir().startsWith('/templates/')) {
        const catalog = await staticManifest()
        const templateName = adDir().split('/')[2]
        const tpl = catalog.templates.find((item) => item.name === templateName)
        for (const size of tpl?.sizes || []) filesBySize.set(size, `/templates/${templateName}/${size}.html`)
      }
    } catch {}
    return
  }
  try {
    const json = await (await fetch('/api/budget?dir=' + encodeURIComponent(adDir()) + '&all=1')).json()
    if (!json.ok) return
    for (const f of json.files) {
      const m = f.path.match(/(?:^|\/)(\d{2,4})x(\d{2,4})\.html?$/i)
      if (m) filesBySize.set(`${m[1]}x${m[2]}`, adDir() + '/' + f.path)
    }
  } catch {}
}

// --- load / round-trip ------------------------------------------------------

async function load(path) {
  clearSelection()
  clearHover()
  if (WEB_MODE) {
    const stored = await getWebFile(path)
    if (stored) {
      const project = await getWebProject(dirname(path))
      const basePath = project?.sourceBase || dirname(path) + '/'
      frame.removeAttribute('src')
      frame.srcdoc = htmlWithBase(stored.content, basePath)
      return
    }
  }
  frame.src = staticPath(path)
}

/** lib.mjs ships a `@media (prefers-reduced-motion: reduce)` rule that force-
 *  stops every animation and snaps to the end frame — a real a11y feature for
 *  the shipped ad, but deadly for the editor: an author whose OS has "reduce
 *  motion" on would see every layer sitting at its final opacity/position,
 *  entrances included, and no scrubbing or playback would visibly move
 *  anything. Strip the rule from the live CSSOM only — it never touches the
 *  <style> tag's source text, so save/export still ship the real rule. */
function neutralizeReducedMotion(doc) {
  for (const ss of doc.styleSheets) {
    try {
      for (let i = ss.cssRules.length - 1; i >= 0; i--) {
        const r = ss.cssRules[i]
        if (r instanceof doc.defaultView.CSSMediaRule && /prefers-reduced-motion/i.test(r.conditionText || r.media.mediaText)) {
          ss.deleteRule(i)
        }
      }
    } catch {}
  }
}

on(frame, 'load', async () => {
  const doc = editDoc()
  neutralizeReducedMotion(doc)
  const declared = (doc.querySelector('meta[name="ad.size"]')?.content || '').match(/width=(\d+),height=(\d+)/)
  const next = pendingDims || (declared ? { w: +declared[1], h: +declared[2] } : currentDims())
  pendingDims = null
  if (restoreHmrState) restoreHmrState = false
  else {
    const incoming = readStateFromHtml(doc.documentElement.outerHTML) || emptyState()
    state = pendingState || incoming
    pendingState = null
  }
  ensureTimelineModel()
  selectTimelineForSize(sizeKey(next.w, next.h))
  hidden.clear()
  addedCount = 0
  lastGeneratedRelSrc = null
  $('tl-duration').value = state.timeline?.duration || 8000
  lastDuration = timelineDuration()
  // a creative that has never been given a loop mark gets one a second before
  // the end: that last second is the frame the ad rests on once it stops
  if (state.timeline.loopEnd == null) {
    state.timeline.loopEnd = Math.max(500, (state.timeline.duration || 8000) - 1000)
    state.timeline.loops = state.timeline.loops || 3
  }
  $('tl-loop-count').value = String(state.timeline?.loops ?? 0)
  const sharedTiming = $('tl-shared')
  if (sharedTiming) sharedTiming.checked = state.timelineMode !== 'per-size'
  const timingScope = $('tl-scope')
  if (timingScope) timingScope.textContent = state.timelineMode === 'per-size' ? 'Per format' : 'Shared across formats'
  syncLoopUi()
  await refreshSizeFiles()
  if (disposed) return
  setDims(next.w, next.h)
  applyContentOverrides()
  const autoSplit = autoSplitNarrowFromSurface(mainSurface)
  rebuildLive()
  if (autoSplit) {
    saveStatus.textContent = 'Split long strip copy into two readable scenes; the second scene is the final stop frame.'
    saveStatus.className = 'ok'
  }
  suggestGenOut()
  refreshAssets()
  refreshBudget()
  // land on the settled frame, not on frame zero where everything is still
  // off-screen or transparent
  requestAnimationFrame(() => seek(settleTime()))
  doc.__mpObserver?.disconnect()
  previewObserver?.disconnect()
  const mo = new MutationObserver(scheduleRefreshPreviews)
  mo.observe(doc.body, { attributes: true, childList: true, subtree: true, characterData: true })
  doc.__mpObserver = mo
  previewObserver = mo
  if (!visibleBoards.size) {
    for (const size of projectSizes()) visibleBoards.add(sizeKey(size.w, size.h))
    renderSizes()
  }
  scheduleRefreshPreviews()
})

function applyContentOverrides(doc = editDoc()) {
  if (!doc) return
  for (const [selector, html] of Object.entries(state.text)) {
    const el = doc.querySelector(selector)
    if (el && el.innerHTML !== html) el.innerHTML = html
  }
  for (const [selector, src] of Object.entries(state.images)) {
    const el = doc.querySelector(selector)
    if (el && el.getAttribute('src') !== src) el.src = src
  }
}


// --- generate art -----------------------------------------------------------

const genStatus = $('gen-status')
const genOutInput = $('gen-out')

function suggestGenOut() {
  if (genOutInput.value.trim()) return
  genOutInput.value = 'assets/generated-' + Date.now() + '.png'
}

on($('gen-btn'), 'click', async () => {
  if (WEB_MODE) {
    genStatus.textContent = 'AI image generation needs the local Node bridge.'
    genStatus.className = 'bad'
    return
  }
  const prompt = $('gen-prompt').value.trim()
  const outRel = genOutInput.value.trim()
  if (!prompt || !outRel) {
    genStatus.textContent = 'Prompt and out path are required.'
    genStatus.className = 'bad'
    return
  }
  genStatus.textContent = 'Generating… (imagegen.mjs via ChatGPT OAuth, can take a while)'
  genStatus.className = ''
  $('gen-btn').disabled = true
  try {
    const res = await fetch('/api/generate', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        prompt,
        out: joinPath(adDir(), outRel),
        size: $('gen-size').value,
        quality: $('gen-quality').value,
        background: $('gen-bg').value,
      }),
    })
    const json = await res.json()
    if (!json.ok) throw new Error(json.error || 'generation failed')
    lastGeneratedRelSrc = relativeTo(adDir(), json.path)
    genStatus.textContent = 'Done: ' + json.path
    genStatus.className = 'ok'
    if (selectedEl && selectedEl.tagName === 'IMG') $('gen-use-btn').disabled = false
    refreshAssets()
    refreshBudget()
  } catch (err) {
    genStatus.textContent = 'Failed: ' + err.message
    genStatus.className = 'bad'
  } finally {
    $('gen-btn').disabled = false
  }
})

on($('gen-use-btn'), 'click', () => {
  if (!selectedEl || selectedEl.tagName !== 'IMG' || !lastGeneratedRelSrc) return
  $('img-src').value = lastGeneratedRelSrc
  $('img-src').dispatchEvent(new Event('change', { bubbles: true }))
})

// --- headless screenshot ----------------------------------------------------

on($('shot-btn'), 'click', async () => {
  const shotStatus = $('shot-status')
  if (WEB_MODE) {
    shotStatus.textContent = 'Capture needs the local Node bridge. Use HTML download for a browser copy.'
    shotStatus.className = 'bad'
    return
  }
  if (!await saveToDisk()) return
  shotStatus.textContent = 'Rendering in headless Chrome…'
  shotStatus.className = ''
  const { w, h } = currentDims()
  try {
    const res = await fetch('/api/screenshot', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ path: adPathInput.value.trim(), width: w, height: h, delayMs: Math.max(500, settleTime() + 200) }),
    })
    const json = await res.json()
    if (!json.ok) throw new Error(json.error)
    shotStatus.textContent = json.path
    shotStatus.className = 'ok'
    const img = $('shot-preview')
    img.src = json.path + '?t=' + Date.now()
    img.style.display = 'block'
  } catch (err) {
    shotStatus.textContent = 'Screenshot failed: ' + err.message
    shotStatus.className = 'bad'
  }
})

on($('validate-btn'), 'click', async () => {
  if (WEB_MODE) {
    await runQualityCheck()
    return
  }
  if (!await saveToDisk({ checkQuality: false })) return
  await runQualityCheck()
})

// --- save / export ----------------------------------------------------------

function serializedHtml(doc, timelineKey = activeTimelineKey) {
  const clone = doc.documentElement.cloneNode(true)
  clone.querySelector('#editor-live')?.remove()
  clone.querySelector('#ob-web-base')?.remove()
  clone.querySelectorAll('[contenteditable]').forEach((n) => n.removeAttribute('contenteditable'))
  state.timeline.duration = timelineDuration()
  rememberActiveTimeline()
  return applyStateToHtml('<!doctype html>\n' + clone.outerHTML, state, timelineKey)
}

async function postSave(path, content) {
  if (WEB_MODE) {
    await putWebFile(path, content, { bytes: new Blob([content]).size, mime: 'text/html' })
    return { ok: true, path }
  }
  const res = await fetch('/api/save', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ path, content }),
  })
  return res.json()
}

/** v1 wrote its overrides into the shared style.css; with the state living in
 *  the HTML that block would now double-apply, so retire it on first save. */
async function retireLegacyCssBlock(doc, adPath) {
  const link = doc.querySelector('link[rel="stylesheet"][href$=".css"]')
  if (!link) return
  const cssPath = joinPath(dirname(adPath), link.getAttribute('href'))
  let css = ''
  try { css = await readAppText(cssPath) } catch { return }
  if (!css.includes(CSS_MARKER)) return
  await postSave(cssPath, css.split(CSS_MARKER)[0].replace(/\s+$/, '') + '\n')
}

async function saveToDisk({ checkQuality = true } = {}) {
  const doc = frame.contentDocument
  if (!doc) return false
  saveStatus.textContent = 'Saving…'
  saveStatus.className = ''
  try {
    const adPath = adPathInput.value.trim()
    if (adPath.startsWith('/templates/')) {
      throw new Error('this is a starter template — click "Use template" to make an editable copy first')
    }
    if (autoSplitNarrowFromSurface(mainSurface)) rebuildLive()
    const r1 = await postSave(adPath, serializedHtml(doc, activeTimelineKey))
    if (!r1.ok) throw new Error(r1.error || 'save failed')
    await retireLegacyCssBlock(doc, adPath)

    let note = ''
    if ($('save-siblings').checked) {
      const siblings = await siblingHtmlPaths(adPath)
      for (const sib of siblings) {
        const sibHtml = await readAppText(sib)
        const r = await postSave(sib, applyStateToHtml(sibHtml, state, sizeKeyFromPath(sib)))
        if (!r.ok) throw new Error(`${sib}: ${r.error}`)
      }
      note = ` (+${siblings.length} sibling size${siblings.length === 1 ? '' : 's'})`
    }
    saveStatus.textContent = WEB_MODE ? 'Saved in this browser' + note : 'Saved ' + adPath + note
    saveStatus.className = 'ok'
    refreshBudget()
    if (checkQuality && !WEB_MODE) await runQualityCheck({ quiet: true })
    return true
  } catch (err) {
    saveStatus.textContent = 'Save failed: ' + err.message
    saveStatus.className = 'bad'
    return false
  }
}

async function siblingHtmlPaths(adPath) {
  if (WEB_MODE) {
    return (await listWebFiles(adDir()))
      .filter((file) => /\.html?$/i.test(file.path))
      .map((file) => file.path)
      .filter((path) => path !== adPath)
  }
  const json = await (await fetch('/api/budget?dir=' + encodeURIComponent(adDir()) + '&all=1')).json()
  if (!json.ok) return []
  return json.files
    .filter((f) => /\.html?$/i.test(f.path))
    .map((f) => adDir() + '/' + f.path)
    .filter((p) => p !== adPath)
}

if ($('save-siblings')) $('save-siblings').checked = true
on($('save-disk-btn'), 'click', saveToDisk)

// --- in-browser code bridge -------------------------------------------------
// This is intentionally a small, explicit surface rather than exposing the
// editor's whole closure. It gives a user (or a DevTools snippet) the same
// useful primitives as the MCP server while keeping every edit on the active
// creative and flowing through the shared emitter.
const codeOverlay = $('code-overlay')
const codeEditor = $('code-editor')
const codeOutput = $('code-output')
const codeStatus = $('code-status')
const CODE_EXAMPLE = `// The active ad is live in the iframe. Try an edit, then save it.\nconst headline = ob.inspect('.headline')\nob.text('.headline', headline.text.toUpperCase())\nob.css('.headline', { top: 20, width: 70 })\nreturn ob.inspect('.headline')`

function copyState() {
  return JSON.parse(JSON.stringify(state))
}

function codeElement(selector) {
  const el = editDoc()?.querySelector(selector)
  if (!el) throw new Error('No layer matched: ' + selector)
  return el
}

function codeInspect(selector) {
  const el = codeElement(selector)
  const box = boxFor(el)
  const cs = getComputedStyle(el)
  return {
    selector,
    label: labelFor(el),
    tag: el.tagName.toLowerCase(),
    text: el.textContent.trim(),
    html: el.innerHTML,
    box: { left: round(box.leftPct), top: round(box.topPct), width: round(box.widthPct), height: round(box.heightPct) },
    computed: { position: cs.position, display: cs.display, color: cs.color, background: cs.backgroundColor, zIndex: cs.zIndex },
  }
}

const codeApi = {
  get state() { return copyState() },
  get html() { return editDoc()?.documentElement.outerHTML || '' },
  inspect: codeInspect,
  select(selector) {
    const el = codeElement(selector)
    selectElement(el)
    return codeInspect(selectorFor(el))
  },
  text(selector, html) {
    const el = codeElement(selector)
    const value = String(html)
    el.innerHTML = value
    state.text[selector] = value
    rebuildLive()
    return codeInspect(selector)
  },
  css(selector, props) {
    codeElement(selector)
    const allowed = ['absolute', 'left', 'top', 'width', 'height', 'rotate', 'zIndex']
    const entry = entryFor(selector, true)
    for (const key of allowed) if (props && props[key] != null) entry[key] = Number(props[key]) || 0
    rebuildLive()
    return { selector, ...entry }
  },
  patch(partial) {
    state = mergeState(state, partial || {})
    applyContentOverrides()
    rebuildLive()
    return copyState()
  },
  addText(value, left = 8, top = 8) {
    addElement('text', { xPct: Number(left), yPct: Number(top) })
    if (selectedEl) {
      selectedEl.textContent = String(value)
      state.text[selectedSelector] = selectedEl.innerHTML
      rebuildLive()
    }
    return selectedSelector
  },
  sizes() { return projectSizes().map((size) => ({ ...size })) },
  async save() { return saveToDisk() },
}

window.openBanner = codeApi

function setCodeMessage(message, kind = '') {
  codeStatus.textContent = message
  codeStatus.className = kind
}

function printCode(value) {
  if (value === undefined) return 'Done.'
  if (typeof value === 'string') return value
  try { return JSON.stringify(value, null, 2) } catch { return String(value) }
}

async function runCode() {
  const source = codeEditor.value.trim()
  if (!source) return
  setCodeMessage('Running…')
  codeOutput.textContent = ''
  try {
    // The only argument is the explicit bridge above; editor internals remain
    // private and the code runs in the local app tab by user request.
    const result = await (new Function('ob', `return (async () => {\n${source}\n})()`))(codeApi)
    codeOutput.textContent = printCode(result)
    setCodeMessage('Applied', 'ok')
  } catch (err) {
    codeOutput.textContent = String(err?.stack || err)
    setCodeMessage('Error', 'bad')
  }
}

codeEditor.value = CODE_EXAMPLE
on($('code-btn'), 'click', () => {
  codeOverlay.hidden = false
  codeEditor.focus()
})
$('code-close') && on($('code-close'), 'click', () => { codeOverlay.hidden = true })
$('code-run') && on($('code-run'), 'click', runCode)
$('code-reset') && on($('code-reset'), 'click', () => {
  codeEditor.value = CODE_EXAMPLE
  codeOutput.textContent = 'Example restored.'
  setCodeMessage('Ready')
})
on(codeOverlay, 'click', (e) => { if (e.target === codeOverlay) codeOverlay.hidden = true })
on(document, 'keydown', (e) => {
  if (e.key === 'Escape' && !codeOverlay.hidden) codeOverlay.hidden = true
  if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && !codeOverlay.hidden) { e.preventDefault(); runCode() }
})

function downloadBlob(filename, content, type) {
  const url = URL.createObjectURL(new Blob([content], { type }))
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 2000)
}

on($('download-html-btn'), 'click', async () => {
  const doc = frame.contentDocument
  if (!doc) return
  if (!WEB_MODE) {
    if (!await saveToDisk()) return
    if (!lastQuality?.pass) {
      saveStatus.textContent = 'HTML download blocked until the quality check passes.'
      saveStatus.className = 'bad'
      return
    }
  }
  downloadBlob(adPathInput.value.trim().split('/').pop() || 'ad.html', serializedHtml(doc), 'text/html')
})

on($('export-zip-btn'), 'click', async () => {
  if (WEB_MODE) {
    saveStatus.textContent = 'Ad zip needs the local Node bridge — HTML and Project downloads work here.'
    saveStatus.className = 'bad'
    return
  }
  if (!await saveToDisk()) return
  if (!lastQuality?.pass) {
    saveStatus.textContent = 'Ad zip blocked until the quality check passes for every size and the final stop frame.'
    saveStatus.className = 'bad'
    return
  }
  await refreshBudget()
  if (lastBudget && !lastBudget.pass) {
    const over = ((lastBudget.total - lastBudget.limit) / 1024).toFixed(1)
    const heaviest = lastBudget.files.slice(0, 3).map((f) => `${(f.bytes / 1024).toFixed(1)} KB ${f.path}`).join('\n')
    const ok = await confirmDialog({
      title: 'Over budget',
      body: `Over budget by ${over} KB — Google Ads will reject this bundle.\n\nHeaviest files:\n${heaviest}\n\nExport anyway?`,
      confirmLabel: 'Export anyway',
    })
    if (!ok) return
  }
  window.location.href = '/api/export-zip?dir=' + encodeURIComponent(adDir())
})

on($('copy-btn'), 'click', () => navigator.clipboard.writeText(exportOut.value).catch(() => {}))

on($('export-project-btn'), 'click', () => {
  const { w, h } = currentDims()
  downloadBlob('open-banner-project.json', JSON.stringify({ adPath: adPathInput.value.trim(), w, h, state }, null, 2), 'application/json')
})

const projectFileInput = $('project-file-input')
on($('load-disk-btn'), 'click', () => projectFileInput.click())
on(projectFileInput, 'change', () => {
  const file = projectFileInput.files[0]
  if (!file) return
  const reader = new FileReader()
  reader.onload = () => {
    try {
      const data = JSON.parse(reader.result)
      if (data.adPath) adPathInput.value = data.adPath
      const incoming = data.state || data // tolerate the v1 project shape
      load(adPathInput.value.trim())
      frame.addEventListener('load', () => {
        state = mergeState(state, incoming)
        applyContentOverrides()
        rebuildLive()
      }, { once: true })
      if (data.w && data.h) setDims(data.w, data.h)
      saveStatus.textContent = 'Project loaded: ' + file.name
      saveStatus.className = 'ok'
    } catch (err) {
      saveStatus.textContent = 'Load failed: ' + err.message
      saveStatus.className = 'bad'
    }
  }
  reader.readAsText(file)
  projectFileInput.value = ''
})

// --- live reload when an agent (MCP) edits the same files -------------------

if (!WEB_MODE) try {
  liveEvents = new EventSource('/api/events')
  on(liveEvents, 'message', (e) => {
    const data = JSON.parse(e.data)
    if (data.type === 'asset') { refreshAssets(); refreshBudget(); return }
    if (data.type === 'ad-created') { refreshTemplates(); return }
    if (data.type === 'file' && data.path === adPathInput.value.trim()) {
      saveStatus.textContent = 'Changed on disk by an agent — reloading…'
      saveStatus.className = ''
      load(adPathInput.value.trim())
    }
  })
} catch {}

// --- timeline panel resize --------------------------------------------------

let resizing = null
on($('tl-grip'), 'mousedown', (e) => {
  resizing = { axis: 'y', startY: e.clientY, startH: $('timeline-panel').offsetHeight }
  e.preventDefault()
})
// long layer names need room, so the layer column is draggable too
on($('tl-vgrip'), 'mousedown', (e) => {
  resizing = { axis: 'x', startX: e.clientX, startW: $('tl-left').offsetWidth }
  e.preventDefault()
})
on(window, 'mousemove', (e) => {
  if (!resizing) return
  if (resizing.axis === 'y') {
    $('timeline-panel').style.height = Math.max(120, Math.min(520, resizing.startH - (e.clientY - resizing.startY))) + 'px'
  } else {
    $('tl-left').style.width = Math.max(160, Math.min(560, resizing.startW + (e.clientX - resizing.startX))) + 'px'
  }
  renderTimeline()
})
on(window, 'mouseup', () => { resizing = null })

// --- keyboard ---------------------------------------------------------------

on(window, 'keydown', (e) => {
  if (editingText || /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName || '')) return
  if (e.key === ' ') { e.preventDefault(); playing ? pause() : play(); return }
  if (e.key === 'Escape') { clearSelection(); return }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'g') {
    e.preventDefault()
    if (e.shiftKey) ungroupSelection(); else groupSelection()
    return
  }
  if (!selectedEl) return
  const nudge = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key]
  if (!nudge) return
  e.preventDefault()
  const box = boxFor(selectedEl)
  const entry = entryFor(selectedSelector, true)
  if (getComputedStyle(selectedEl).position === 'static') entry.absolute = true
  const stepPct = e.shiftKey ? 5 : 1
  entry.left = (entry.left ?? box.leftPct) + nudge[0] * stepPct
  entry.top = (entry.top ?? box.topPct) + nudge[1] * stepPct
  $('p-left').value = round(entry.left)
  $('p-top').value = round(entry.top)
  rebuildLive()
  requestAnimationFrame(syncSelectionOutline)
})

// HMR lifecycle --------------------------------------------------------------
// Keep the editor model alive across a Svelte component swap. The DOM is
// refreshed by Svelte, then App.svelte calls initEngine({ bootstrap: false })
// and the next iframe load reapplies this in-memory state.
activeEngineDispose = () => {
  disposed = true
  playing = false
  resizing = null
  clearTimeout(mpTimer)
  clearTimeout(previewTimer)
  rulerObserver?.disconnect()
  previewObserver?.disconnect()
  liveEvents?.close()
  for (const remove of listeners.splice(0)) remove()
  try {
    window.__openBannerHmrSnapshot = {
      state,
      canvas,
      visibleBoards: [...visibleBoards],
      boardSort,
      boardGap,
      activePath: adPathInput.value.trim(),
    }
  } catch {}
}

// initial
setDims(canvas.w, canvas.h)
refreshTemplates()
load(previousSession?.activePath || adPathInput.value.trim())

}
