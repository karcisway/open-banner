<!-- Markup only — #layers-list, #tl-ruler, #tl-tracks are populated by
     engine.js's renderLayers()/renderTimeline(); clip drag-to-retime is
     wired there too (startClipDrag). -->
<div id="tl-grip" title="Drag to resize the timeline"></div>
<div id="timeline-panel">
  <!-- The transport is a full-width timeline header, like a compact motion
       panel: controls no longer compete with the layer names for width. -->
  <div id="tl-transport">
    <div class="tl-row">
      <span class="tl-title">Timeline</span>
      <span class="tl-divider"></span>
      <!-- icons are filled in by engine.js from its inline SVG set -->
      <button class="btn small icon" id="tl-play" title="Play / pause"></button>
      <button class="btn small icon" id="tl-stop" title="Back to 0"></button>
      <button class="btn small icon" id="tl-settle" title="Jump to the settled frame (after entrances, before exits)"></button>
      <button class="btn small icon" id="tl-loop" title="Loop the preview"></button>
      <select id="tl-loop-count" title="How many times the loop body repeats before the outro">
        <option value="2">2×</option>
        <option value="3" selected>3×</option>
        <option value="4">4×</option>
        <option value="5">5×</option>
        <option value="0">max</option>
      </select>
      <span id="tl-time">0.00 s</span>
    </div>
    <div class="tl-row">
      <span class="tl-subtitle">View</span>
      <button class="btn small icon" id="tl-zoom-out" title="Zoom out"></button>
      <button class="btn small icon" id="tl-zoom-fit" title="Fit the whole timeline to the width"></button>
      <button class="btn small icon" id="tl-zoom-in" title="Zoom in (ctrl/⌘ + wheel over the tracks)"></button>
      <span class="spacer"></span>
      <label class="tl-duration-label" for="tl-duration">Duration</label>
      <input type="number" id="tl-duration" step="500" value="8000" title="Total timeline length (ms)">
      <span class="tl-unit">ms</span>
      <label class="tl-shared-label" title="Keep one timing for every declared format">
        <input type="checkbox" id="tl-shared" checked>
        <span>Shared timing</span>
      </label>
      <span id="tl-scope" class="tl-scope">Shared across formats</span>
    </div>
  </div>
  <div class="timeline-body">
    <div id="tl-left">
      <div id="tl-layers-head">
        <span>Layers</span>
        <span class="spacer" aria-hidden="true"></span>
        <button class="btn small" id="layers-text-front-btn">Text to front</button>
        <button class="btn small" id="layers-stage-btn" title="Give every layer a staged entrance, back to front">Auto-stage</button>
      </div>
      <div id="layers-list"></div>
    </div>
    <div id="tl-vgrip" title="Drag to widen the layer list"></div>
    <div id="tl-right">
      <div id="tl-ruler"></div>
      <div id="tl-tracks"></div>
      <div id="loop-mark" style="display:none" title="Loop mark — everything left of it repeats, everything right of it plays once at the end"><i></i></div>
      <div id="playhead" style="left:0"></div>
    </div>
  </div>
</div>
