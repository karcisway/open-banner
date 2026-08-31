// The animation library. One definition per preset, shared by the editor UI,
// the CSS emitter, and the MCP server's `list_animations` tool.
//
// Each preset builds only the keyframes it needs, and the emitter only writes
// keyframes for presets an element actually uses — so an exported creative
// never carries the rest of the library.

const px = (n) => `${Math.round(n)}px`

/**
 * kf(opts) -> keyframe body string. `opts` carries per-element knobs:
 *   distance (px), scale, degrees, blur (px).
 * `dir` marks whether a preset belongs in the In or Out slot.
 */
export const ANIMS = {
  none: { label: 'None', dir: 'both', kf: () => null },

  'fade-in': { label: 'Fade in', dir: 'in', kf: () => '0% { opacity: 0; } 100% { opacity: 1; }' },
  'slide-in-left': {
    label: 'Slide in ← left', dir: 'in', knobs: ['distance'],
    kf: (o) => `0% { opacity: 0; transform: translateX(${px(-o.distance)}) var(--ob-rot,); } 100% { opacity: 1; transform: var(--ob-rot,); }`,
  },
  'slide-in-right': {
    label: 'Slide in → right', dir: 'in', knobs: ['distance'],
    kf: (o) => `0% { opacity: 0; transform: translateX(${px(o.distance)}) var(--ob-rot,); } 100% { opacity: 1; transform: var(--ob-rot,); }`,
  },
  'slide-in-up': {
    label: 'Slide in ↑ up', dir: 'in', knobs: ['distance'],
    kf: (o) => `0% { opacity: 0; transform: translateY(${px(o.distance)}) var(--ob-rot,); } 100% { opacity: 1; transform: var(--ob-rot,); }`,
  },
  'slide-in-down': {
    label: 'Slide in ↓ down', dir: 'in', knobs: ['distance'],
    kf: (o) => `0% { opacity: 0; transform: translateY(${px(-o.distance)}) var(--ob-rot,); } 100% { opacity: 1; transform: var(--ob-rot,); }`,
  },
  'zoom-in': {
    label: 'Zoom in', dir: 'in', knobs: ['scale'],
    kf: (o) => `0% { opacity: 0; transform: scale(${o.scale}) var(--ob-rot,); } 100% { opacity: 1; transform: var(--ob-rot,); }`,
  },
  'blow-in': {
    label: 'Blow in (big → normal)', dir: 'in', knobs: ['scale', 'blur'],
    kf: (o) => `0% { opacity: 0; transform: scale(${Math.max(1.4, 1 / (o.scale || 0.4))}) var(--ob-rot,); filter: blur(${px(o.blur)}); } 100% { opacity: 1; transform: var(--ob-rot,); filter: none; }`,
  },
  'grow-in': {
    label: 'Grow in (from nothing)', dir: 'in',
    kf: () => '0% { opacity: 0; transform: scale(0) var(--ob-rot,); } 100% { opacity: 1; transform: var(--ob-rot,); }',
  },
  'pop-in': {
    label: 'Pop in (overshoot)', dir: 'in',
    kf: () => '0% { opacity: 0; transform: scale(.7) var(--ob-rot,); } 60% { opacity: 1; transform: scale(1.06) var(--ob-rot,); } 100% { opacity: 1; transform: var(--ob-rot,); }',
    ease: 'cubic-bezier(.2,1.4,.4,1)',
  },
  'bounce-in': {
    label: 'Bounce in', dir: 'in', knobs: ['distance'],
    kf: (o) => `0% { opacity: 0; transform: translateY(${px(-o.distance)}) var(--ob-rot,); } 55% { opacity: 1; transform: translateY(${px(o.distance * 0.18)}) var(--ob-rot,); } 80% { transform: translateY(${px(-o.distance * 0.07)}) var(--ob-rot,); } 100% { transform: var(--ob-rot,); }`,
  },
  'rotate-in': {
    label: 'Rotate in', dir: 'in', knobs: ['degrees'],
    kf: (o) => `0% { opacity: 0; transform: rotate(${o.degrees}deg) scale(.8) var(--ob-rot,); } 100% { opacity: 1; transform: var(--ob-rot,); }`,
  },
  'flip-in-x': {
    label: 'Flip in (X axis)', dir: 'in',
    kf: () => '0% { opacity: 0; transform: perspective(600px) rotateX(80deg) var(--ob-rot,); } 100% { opacity: 1; transform: var(--ob-rot,); }',
  },
  'flip-in-y': {
    label: 'Flip in (Y axis)', dir: 'in',
    kf: () => '0% { opacity: 0; transform: perspective(600px) rotateY(80deg) var(--ob-rot,); } 100% { opacity: 1; transform: var(--ob-rot,); }',
  },
  'blur-in': {
    label: 'Blur in', dir: 'in', knobs: ['blur'],
    kf: (o) => `0% { opacity: 0; filter: blur(${px(o.blur)}); } 100% { opacity: 1; filter: none; }`,
  },
  'wipe-in-left': {
    label: 'Wipe in ← left', dir: 'in',
    kf: () => '0% { opacity: 0; clip-path: inset(0 100% 0 0); } 100% { opacity: 1; clip-path: inset(0 0 0 0); }',
  },
  'wipe-in-up': {
    label: 'Wipe in ↑ up', dir: 'in',
    kf: () => '0% { opacity: 0; clip-path: inset(100% 0 0 0); } 100% { opacity: 1; clip-path: inset(0 0 0 0); }',
  },
  custom: {
    label: 'Custom offset', dir: 'in', knobs: ['fromx', 'fromy', 'fade'],
    kf: (o) => `0% { opacity: ${o.fade === false ? 1 : 0}; transform: translate(${px(o.fromx || 0)}, ${px(o.fromy || 0)}) var(--ob-rot,); } 100% { opacity: 1; transform: var(--ob-rot,); }`,
  },

  'fade-out': { label: 'Fade out', dir: 'out', kf: () => '0% { opacity: 1; } 100% { opacity: 0; }' },
  'slide-out-left': {
    label: 'Slide out ← left', dir: 'out', knobs: ['distance'],
    kf: (o) => `0% { opacity: 1; transform: var(--ob-rot,); } 100% { opacity: 0; transform: translateX(${px(-o.distance)}) var(--ob-rot,); }`,
  },
  'slide-out-right': {
    label: 'Slide out → right', dir: 'out', knobs: ['distance'],
    kf: (o) => `0% { opacity: 1; transform: var(--ob-rot,); } 100% { opacity: 0; transform: translateX(${px(o.distance)}) var(--ob-rot,); }`,
  },
  'slide-out-up': {
    label: 'Slide out ↑ up', dir: 'out', knobs: ['distance'],
    kf: (o) => `0% { opacity: 1; transform: var(--ob-rot,); } 100% { opacity: 0; transform: translateY(${px(-o.distance)}) var(--ob-rot,); }`,
  },
  'slide-out-down': {
    label: 'Slide out ↓ down', dir: 'out', knobs: ['distance'],
    kf: (o) => `0% { opacity: 1; transform: var(--ob-rot,); } 100% { opacity: 0; transform: translateY(${px(o.distance)}) var(--ob-rot,); }`,
  },
  'zoom-out': {
    label: 'Zoom out', dir: 'out', knobs: ['scale'],
    kf: (o) => `0% { opacity: 1; transform: var(--ob-rot,); } 100% { opacity: 0; transform: scale(${o.scale}) var(--ob-rot,); }`,
  },
  'blow-out': {
    label: 'Blow out (normal → big)', dir: 'out', knobs: ['blur'],
    kf: (o) => `0% { opacity: 1; transform: var(--ob-rot,); filter: none; } 100% { opacity: 0; transform: scale(1.8) var(--ob-rot,); filter: blur(${px(o.blur)}); }`,
  },
  'shrink-out': {
    label: 'Shrink out (to nothing)', dir: 'out',
    kf: () => '0% { opacity: 1; transform: var(--ob-rot,); } 100% { opacity: 0; transform: scale(0) var(--ob-rot,); }',
  },
  'rotate-out': {
    label: 'Rotate out', dir: 'out', knobs: ['degrees'],
    kf: (o) => `0% { opacity: 1; transform: var(--ob-rot,); } 100% { opacity: 0; transform: rotate(${o.degrees}deg) scale(.8) var(--ob-rot,); }`,
  },
  'flip-out-x': {
    label: 'Flip out (X axis)', dir: 'out',
    kf: () => '0% { opacity: 1; transform: var(--ob-rot,); } 100% { opacity: 0; transform: perspective(600px) rotateX(-80deg) var(--ob-rot,); }',
  },
  'flip-out-y': {
    label: 'Flip out (Y axis)', dir: 'out',
    kf: () => '0% { opacity: 1; transform: var(--ob-rot,); } 100% { opacity: 0; transform: perspective(600px) rotateY(-80deg) var(--ob-rot,); }',
  },
  'blur-out': {
    label: 'Blur out', dir: 'out', knobs: ['blur'],
    kf: (o) => `0% { opacity: 1; filter: none; } 100% { opacity: 0; filter: blur(${px(o.blur)}); }`,
  },
  'wipe-out-right': {
    label: 'Wipe out → right', dir: 'out',
    kf: () => '0% { clip-path: inset(0 0 0 0); } 100% { clip-path: inset(0 0 0 100%); }',
  },
}

export const DEFAULT_OPTS = { distance: 24, scale: 0.6, degrees: -8, blur: 8, fromx: 0, fromy: 10, fade: true }

export function presetsFor(dir) {
  return Object.entries(ANIMS)
    .filter(([, a]) => a.dir === dir || a.dir === 'both')
    .map(([name, a]) => ({ name, label: a.label, knobs: a.knobs || [] }))
}

export function defaultsFor(name) {
  const a = ANIMS[name]
  const out = {}
  for (const k of a?.knobs || []) out[k] = DEFAULT_OPTS[k]
  return out
}

/** Keyframe body for a preset, or null when the preset is `none`/unknown. */
export function keyframeBody(name, opts = {}) {
  const a = ANIMS[name]
  if (!a) return null
  return a.kf({ ...DEFAULT_OPTS, ...opts })
}

export function suggestedEase(name) {
  return ANIMS[name]?.ease || null
}

// --- ambient loops ----------------------------------------------------------
//
// A third slot, distinct from In/Out: motion that runs *while* the layer sits
// on screen (a slow push on a photo, a floating badge). Google Ads requires an
// ad's animation to stop within 30s, so these are emitted with a finite
// iteration count that covers that window rather than `infinite`.

export const AMBIENT_WINDOW_MS = 30000

Object.assign(ANIMS, {
  'slow-zoom': {
    label: 'Slow zoom (Ken Burns)', dir: 'amb', knobs: ['scale'],
    kf: (o) => `0% { transform: scale(1) var(--ob-rot,); } 100% { transform: scale(${Math.max(1.02, 1 + Math.abs(1 - (o.scale ?? 0.6)) * 0.25)}) var(--ob-rot,); }`,
    ease: 'ease-in-out',
  },
  'pan-zoom': {
    label: 'Pan + zoom', dir: 'amb', knobs: ['distance', 'scale'],
    kf: (o) => `0% { transform: scale(1.04) translate(0, 0) var(--ob-rot,); } 100% { transform: scale(1.12) translate(${px(-(o.distance ?? 24) / 2)}, ${px(-(o.distance ?? 24) / 4)}) var(--ob-rot,); }`,
    ease: 'ease-in-out',
  },
  float: {
    label: 'Float up/down', dir: 'amb', knobs: ['distance'],
    kf: (o) => `0% { transform: translateY(0) var(--ob-rot,); } 100% { transform: translateY(${px(-Math.max(2, (o.distance ?? 24) / 4))}) var(--ob-rot,); }`,
    ease: 'ease-in-out',
  },
  pulse: {
    label: 'Pulse', dir: 'amb',
    kf: () => '0% { transform: scale(1) var(--ob-rot,); } 100% { transform: scale(1.05) var(--ob-rot,); }',
    ease: 'ease-in-out',
  },
  sway: {
    label: 'Sway', dir: 'amb', knobs: ['degrees'],
    kf: (o) => `0% { transform: rotate(${-Math.abs(o.degrees ?? 3) / 2}deg) var(--ob-rot,); } 100% { transform: rotate(${Math.abs(o.degrees ?? 3) / 2}deg) var(--ob-rot,); }`,
    ease: 'ease-in-out',
  },
})
