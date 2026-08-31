# Open Banner

A browser-based editor for building and fine-tuning HTML5 display ads, with
responsive previews, animation timelines, asset handling, and Google Ads size
budget checks.

A local editor for building and hand-tuning HTML5 display creatives — starter
templates, layer list, keyframe timeline with in/out animations, asset library,
resolution preview, inline text editing, ChatGPT-OAuth art generation, a live
export-size meter against the Google Ads 150 KB cap, and an MCP server so an
outside model (ChatGPT, Claude) can drive the same creatives and *look at* what
it made.

The editor source lives at the project root as a small Svelte/Vite app. The
Node bridge and MCP server stay alongside it, while production frontend output
is generated into `dist/`.

## Run it

```bash
npm run dev
```

Then open `http://localhost:5173/`. The bridge runs on port 8791 behind the
dev server. `npm run dev` identifies its bridge and Vite ports with an
`X-OpenBanner` response header: an existing OpenBanner process is restarted,
while an unrelated process is left alone and the next port is tried. Custom
ports are available with `npm run dev -- --port=8080 --vite-port=5174`.

The bridge server serves the repo same-origin and adds the endpoints a static
file server can't: `/api/save`, `/api/upload`, `/api/generate`,
`/api/screenshot`, `/api/assets`, `/api/templates`, `/api/new-ad`,
`/api/budget`, `/api/export-zip`, and `/api/events` (live reload). Every path is rejected if it resolves outside the
repo root.

## Free web version

The production build runs as a static site on GitHub Pages. In **Web mode**,
creatives, edits, projects, and uploaded assets are stored in the browser's
IndexedDB, so no server or paid database is required. The local Node bridge is
still available for filesystem saves, ZIP exports, headless screenshots, and
AI image generation.

To publish it from GitHub, enable **Settings → Pages → GitHub Actions** once.
Every push to `main` then builds and deploys `dist/` using
[`.github/workflows/pages.yml`](.github/workflows/pages.yml). The site is
available at `https://<account>.github.io/<repository>/`.

The browser copy is private to each browser profile. Use **Project** or
**HTML** in the toolbar to move work between browsers or download a creative.

## The window

```
┌ OpenBanner · Load ▾ · the project's size chips · + ······ breakpoint badge · size ring ┐
├ toolbar ── save · export .zip · standalone HTML · project .json · screenshot ──────────┤
│ templates│            canvas (live iframe, click to select)           │ inspector      │
├──────────┴──────────────────────────────────────────────────────────────────────────── │
│ layers + transport │ timeline ruler, one track per layer, In / Out bars, playhead      │
└────────────────────────────────────────────────────────────────────────────────────────┘
```

## Use it

**Opening a creative** — **Load ▾** lists everything in `ads/` with its sizes and
current weight; pick one and it opens. (There is no path box: the creative you
are editing is whatever the chips and the Load menu say it is.)

**The project's resolutions** — the chips beside Load are the sizes *this*
creative ships. A filled dot means that size has its own HTML file and clicking
the chip opens it; a grey dot means the size is previewed against the creative's
breakpoints without a file of its own. **+** adds a resolution (`250x250`,
`300 x 600`, whatever parses) and offers to write that size's file from the
current design — correct `ad.size` meta and canvas box included. The `×` on a
chip drops the size from the list (it never deletes a file). The list is saved
with the creative, so it comes back next session and travels with the folder.

The iframe is resized as you switch, so the ad's own `@media` breakpoints (see
the responsive-sizing section of
[../references/format-contract.md](../references/format-contract.md)) react as
they will when Google serves that size. The badge shows the active tier
(`default`, `breakpoint1` short strip, `breakpoint2` tall). Position, z-index
and animation edits are scoped to the tier you're previewing — a drag at
`320x50` only affects the short-strip breakpoint.

**Start from a template** — the Templates tab lists starter creatives with live
thumbnails: **Editorial split** (magazine-like serif composition), **Neon grid**
(luminous CSS grid and orb), **Mono studio** (premium monochrome layout), plus
**Flat stack** and **Blank**. The three new families ship 300×250, 336×280,
320×50, 728×90 and 300×600 off one stylesheet, and deliberately carry no
entrance motion — you set that on the timeline, so the export only contains
keyframes you chose. **Use template** copies it to `ads/<your-name>/` and opens
it; **Preview** loads the template itself read-only (saving one is refused).

**Transform box** — a selected layer gets a Photoshop-style box: eight square
handles resize it (corner handles with **Shift** keep the aspect ratio, and the
opposite corner stays pinned), and the round knob above it rotates (**Shift**
snaps to 15°). Both work on a rotated layer — the drag is measured in the
layer's own rotated frame — and both write plain percentages plus a rotation
into the same breakpoint-scoped override as everything else. Rotation is emitted
as `--ob-rot` and every animation preset composes its transform with it, so a
layer keeps its angle while it slides, zooms or flips in.

**Select and position** — a click selects the whole layer group (`.copy`, not
the `<em>` buried inside it, which is the thing the ad actually positions). Hold
**Alt** to drill into a child, or use the child buttons that appear under
Selection; **▲ Parent** goes back up. Drag on the canvas, nudge with arrow keys
(Shift for a bigger step), or type exact `left`/`top`/`width`/`height`
percentages (there is a Rotate field too). A layer the stylesheet left in normal flow is taken out of it on
first drag (`position: absolute` is recorded alongside its measured box) —
otherwise left/top would do nothing.

**Add and remove layers** — **＋ Text** drops an editable text layer on the
scene and puts you straight into typing; **＋ Image** adds an image layer to
fill from the asset rail or the generator; **🗑 Delete layer** removes the
selected one (it confirms first for anything that was in the original file).
Added layers are ordinary elements in the saved HTML, so they animate, restack
and export like everything else.

**Layers** — one row per top-level scene layer, front to back. ▲/▼ restack
(writing a `z-index` override), 👁 hides a layer while you work on what's under
it (editor-only, never saved), **Text to front** applies the sane default: text
on top, media in the middle, scrims at the bottom. **Auto-stage** gives the whole
creative a staged entrance back-to-front in one click — art fades in, copy slides
up, the CTA pops, images pick up a slow zoom — a starting point to retime, not a
finished storyboard. Split text pieces are listed indented under the layer they
came from.

**Timeline** — every layer gets one **clip**, always: a bar covering the span it
is on screen, with the entrance as a blue cap on the left end and the exit as an
amber cap on the right. A layer with no animation still gets a clip running the
whole length with two `＋` ends, so the timeline shows the storyboard rather than
an empty grid.

Everything is done on the clip itself:

| Grab | Does |
| --- | --- |
| the middle | slides entrance and exit together |
| the left edge | when the entrance starts (creates a fade-in if there was none) |
| the inner edge of the blue cap | how long the entrance runs |
| the inner edge of the amber cap | when the exit starts (creates a fade-out if there was none) |
| the right edge | how long the exit runs |
| double-click a coloured cap | clears that animation |

The inspector fields and the clip are two views of the same numbers. A hatched
grey bar is motion the ad's *own* stylesheet performs — shown so the storyboard
reflects the real creative; picking an In preset replaces it. A violet dashed
strip along the bottom of a clip means the layer also carries an ambient loop.

Changing an animation plays it back straight away. Without that the change is
invisible: the canvas rests on the settled frame, where every entrance has
already finished — which is exactly why a fresh "fade in" used to look like it
did nothing.

▶ plays the creative through the iframe's real CSS animations (space bar too),
■ returns to zero, **⇥** jumps to the settled frame — after every entrance,
before any exit — which is also where a freshly loaded ad lands, so you are
never editing a frame where half the layers are still transparent. The final
pass intentionally keeps the creative visible as a real stop frame. Clicking
the ruler scrubs. The total length (default 8000 ms) is saved with the creative.

The timeline transport starts in **Shared timing** mode, so all formats stay in
sync as before. Turn it off to give each declared size its own duration, loop
mark and repeat count. Saving with **all sizes in folder** keeps those per-format
timelines in their matching HTML files, while the live preview row renders each
format with its own timing.

**Animation library** — pick a preset per slot in the inspector:

| Slot | Presets |
| --- | --- |
| In | Fade · Slide (← → ↑ ↓) · Zoom · Blow · Grow · Pop (overshoot) · Bounce · Rotate · Flip X/Y · Blur · Wipe (← ↑) · Custom offset |
| Out | Fade · Slide (← → ↑ ↓) · Zoom · Blow · Shrink · Rotate · Flip X/Y · Blur · Wipe → |
| Ambient | Slow zoom (Ken Burns) · Pan + zoom · Float · Pulse · Sway |

**Ambient loops** are the third slot: motion that runs *while* the layer sits on
screen, the cheapest way to stop a static ad looking dead. They carry no fill
mode, so an entrance still owns the transform until the loop's start time, and
they are emitted with a finite iteration count that stops the motion at 30 s —
the limit Google Ads puts on an ad's animation.

Each preset exposes only the knobs it uses (distance, scale, degrees, blur), and
**only the keyframes an element actually uses are written into the file** — the
rest of the library never reaches the export. The full list is also available to
agents via the MCP `list_animations` tool and at `GET /api/animations`.

**Edit text in place** — double-click any text element; click away to commit.

**Assets** — the Assets tab lists every image/video in the ad's folder with its
byte size (amber = heavy for a 150 KB bundle). **Drag one onto the canvas** to
place it: dropped on an image layer it replaces that image, dropped anywhere else
it creates a new image layer where you let go. Dragging a file in from the
desktop uploads it into the ad's `assets/` folder first, then places it. Clicking
an asset applies it to the selected `<img>` layer; **＋** uploads without placing.

**Splitting text into layers** — select a text layer and hit **Split lines** or
**Split words**. Each piece is wrapped in a `<span class="ob-part">` in the HTML
(the wrappers are part of the design and ship with it, not editor state), and
each piece gets its own selector, its own timeline track and its own animation.
**Stagger the parts** then gives them one entrance with a per-piece step — the
word-by-word reveal. **Unsplit** unwraps them again and drops the overrides that
pointed at the pieces. Clicking the canvas still selects the whole text layer
first; a second click inside it selects the individual piece.

On short horizontal formats (height ≤ 100px), long plain-text layers are
automatically split into two readable timeline scenes when they would be too
tight. The second scene is marked as the final stop copy and has no exit, so
the ad finishes with readable text instead of a blank or partial frame.

**Generate art** — prompt, output path relative to the ad's folder,
size/quality/background, **Generate**. This calls the `image-gen` skill's
`imagegen.mjs` (gpt-image-2 via the local ChatGPT-OAuth proxy — no API key,
nothing billed per image) server-side and drops the result into the asset rail.

**Screenshot** — saves, then renders the real file in headless Chrome at the
current canvas size and shows the PNG. Same shot the MCP `screenshot_ad` tool
returns, so a model and a person are looking at the same thing.

**Size ring** — the ring in the toolbar corner is the percentage of the budget an
export would *actually* use: referenced files only, editor state stripped. Amber
past 80%, red over the limit. Click it for the limit field (KB, remembered per
browser; Google Ads' hard cap is 150) and the list of heaviest files plus
anything excluded as unused. Exporting over the limit asks for confirmation.

**Save to disk** — writes the loaded HTML with your text and image edits baked
into the DOM, plus two idempotent blocks: a `<style id="open-banner-overrides">`
with the emitted CSS, and a small `<script id="open-banner-state">` JSON block
holding the editor state. Saving again replaces both rather than stacking
copies, and reopening the file is a real re-edit, not a fresh start. Tick **all
sizes in folder** to write the same state into every sibling size file. (A
v1-era `/* === open-banner overrides === */` block in a shared `style.css` is
retired on first save, since the state now lives in the HTML.)

**Export ad (.zip, ready to upload)** — saves, then downloads a ZIP built by a
dependency-free store-only writer. It contains only files reachable from the
creative's HTML, with the editor state block stripped — unused art, old
variants, `.md` notes and dotfiles stay behind. This is the file to hand to
Google Ads / Display & Video 360.

**Download standalone HTML** — same bake-in, browser download instead of a disk
write (useful with only a static server running).

**Export / load project (.json)** — a portable snapshot of an in-progress
session. Once **Save to disk** has run, the edits already live in the real
files.

**Code lab** — the toolbar's **〈/〉 Code lab** button opens a small JavaScript
surface that runs against the active creative in the browser. It uses the same
state and CSS emitter as the visual editor, so code changes are immediately
visible in the canvas and can be persisted with `await ob.save()`. The bridge
exposes `ob.inspect(selector)`, `ob.text(selector, html)`,
`ob.css(selector, { left, top, width, height, rotate, zIndex })`,
`ob.patch(partialState)`, `ob.select(selector)`, `ob.addText(text, left, top)`,
`ob.sizes()`, and `ob.state`. The same object is available to DevTools snippets
as `window.openBanner`.

## MCP: let a model drive the editor

```bash
node mcp-server.mjs      # stdio JSON-RPC, no deps
```

Register it with any MCP client:

```bash
claude mcp add open-banner -- node <repo>/mcp-server.mjs
```

```json
{ "mcpServers": { "open-banner": { "command": "node", "args": ["<repo>/mcp-server.mjs"] } } }
```

| Tool | What it does |
| --- | --- |
| `list_ads` | creatives in `ads/`, their size variants, current bytes |
| `read_ad` | one HTML file plus its saved editor state |
| `write_file` | write any text file in the repo |
| `list_templates` | starter templates, what each is for, sizes it ships |
| `new_ad_from_template` | copy a template into `ads/<name>/` and return the entry file |
| `list_animations` | every In / Out / ambient preset and the knobs it takes |
| `patch_ad` | merge a partial state (position, z-index, In/Out animation, text, image src) and re-emit the CSS; `applyToSiblings` writes it to every size |
| `generate_image` | gpt-image-2 through the local ChatGPT-OAuth proxy |
| `screenshot_ad` | headless-Chrome render, returned as an image — the model sees its own edit |
| `preflight_ad` | measure stable text bboxes and timing windows before screenshots; returns relocation deltas or marks a collision layout-required |
| `list_assets` | images/videos in a creative folder with sizes |
| `check_budget` | what an export would ship vs. the limit, heaviest files, what was excluded |
| `export_zip` | build the upload ZIP; refuses to go over the limit without `force` |

The intended loop is `list_templates / list_ads → new_ad_from_template / read_ad → generate_image / patch_ad →
screenshot_ad → iterate → check_budget → export_zip`. Because the MCP server and
the browser editor share one emitter (`src/lib/emit.mjs`) and one animation
library (`src/lib/animations.mjs`), an agent's edit and a person's edit
produce the same bytes.
Every agent write pings the bridge server, and any editor tab open on that file
reloads itself — so you can watch a model work.

`screenshot_ad` needs `server.mjs` running (it renders through it) and a
Chrome/Edge install; point `OPEN_BANNER_CHROME` at the binary if it isn't in the
usual place, and `OPEN_BANNER_PORT` at the bridge if you moved it.

The Quality check action and the MCP validate_ad tool render every declared size in
the creative. They pause at regular intervals, at the end of every finite
entrance animation, and at deterministic random points. A collision is ignored
while either involved layer is still in a visual transition, then checked again
once both layers are stable. The same run includes the bbox/timing preflight;
stable collisions return the two selectors, overlap window, and a heuristic
pixel/percentage relocation proposal, or `layout-required` when no safe move
fits the viewport. Text must keep at least 4px from other independent text
boxes and a 5px minimum frame margin (slightly larger on taller formats), and
relocation proposals use that inset safe viewport too. Static layout, settled,
and stop frames also check clipping, text below the 10px minimum, and required
final-frame copy.
Each returned layer includes browser CSS-pixel `x`, `y`, `w`, and `h`
coordinates (also grouped under `box`), while text layers additionally include
their measured `contentBox`, computed minimum font size, and frame snapshots.
Save runs the check automatically, and HTML/ZIP export is blocked until every
size passes.

Run `npm run test:quality-browser` for the headless regression fixture: its
static, settled, and stop frames are clean, and two nested text fragments cross
only while their entrance transforms are active, so the quality gate deliberately
ignores that transition overlap.

The editor opens every declared size as a live, editable board by default. The
boards are fitted visually with an outer scale only; their authored CSS pixel
positions stay intact. Selection, inspector changes, text edits, and timeline
scrubbing use one shared state and playhead across all boards, and Save syncs
all size files by default.

## Layout of the code

| File | Owns |
| --- | --- |
| `src/` / `index.html` | the editor UI source |
| `templates/` | starter creatives (one folder each, `meta.json` describes it) |
| `src/lib/animations.mjs` | the animation preset library (shared) |
| `src/lib/emit.mjs` | CSS emission and the on-disk state format (shared) |
| `lib.mjs` | paths, shippable-file scan, budget, ZIP, screenshot, imagegen |
| `server.mjs` | HTTP bridge for the browser |
| `mcp-server.mjs` | MCP stdio server for agents |

## Limitations

- Text and image overrides are not breakpoint-scoped — real creatives keep the
  same copy across sizes. Position, z-index and animation overrides are.
- An animation edit replaces whatever entrance the element already had at that
  breakpoint rather than patching the original keyframes in place.
- Timeline playback drives the iframe's CSS animations; motion the ad's own
  JavaScript performs is not scrubbable.
- Layers added with ＋ Text / ＋ Image carry inline styles and live only in the
  size file you added them to — tick **all sizes in folder** before saving, or
  add them per size.
- `Save`, `Generate`, `Screenshot`, assets and the budget meter need the Node
  bridge server. A plain static server still gives preview, position, animation
  editing and **Download standalone HTML**.
