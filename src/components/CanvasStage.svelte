<!-- Markup only — selection overlay/hover boxes are appended into #stage by
     engine.js at runtime (placeBox), not templated here. -->
<div id="canvas-col">
  <div id="board-tools" role="toolbar" aria-label="Artboard arrangement">
    <span class="board-tools-title">Artboards</span>
    <label class="board-control">
      <span>Arrange</span>
      <select id="board-sort" aria-label="Arrange artboards">
        <option value="masonry">Masonry (compact)</option>
        <option value="declared">Declared order</option>
        <option value="width">Largest width</option>
        <option value="height">Tallest first</option>
        <option value="area">Largest area</option>
      </select>
    </label>
    <label class="board-control gap-control">
      <span>Gap</span>
      <input id="board-gap" type="number" min="4" max="48" step="1" value="12" aria-label="Artboard gap">
      <span>px</span>
    </label>
    <button class="btn small" id="board-reset" type="button">Reset</button>
  </div>
  <div id="stage-wrap">
    <div id="board-row">
      <div id="stage-col">
        <div id="stage">
          <iframe id="frame" src="" scrolling="no" title="Ad preview"></iframe>
          <div id="hit-layer"></div>
        </div>
        <div class="mp-label active-label" id="stage-label"></div>
      </div>
      <div id="mp-list"></div>
    </div>
  </div>
</div>
