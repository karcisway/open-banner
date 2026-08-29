<!-- Markup only — behavior wired against these ids by engine.js's initEngine(). -->
<div id="toolbar">
  <div id="brand">Open<span>Banner</span></div>
  <div class="menu-anchor">
    <button class="btn" id="load-btn">Load ▾</button>
    <div id="load-menu" class="popover" hidden></div>
  </div>
  <div id="sizes"></div>
  <div class="spacer"></div>
  <div id="bp-badge" class="default">default</div>
  <div class="menu-anchor">
    <button id="budget-ring" title="What an export would ship, against the limit — click for the breakdown">
      <svg viewBox="0 0 36 36" aria-hidden="true">
        <circle class="track" cx="18" cy="18" r="15.5"></circle>
        <circle class="fill" cx="18" cy="18" r="15.5"></circle>
      </svg>
      <span id="budget-pct">—</span>
    </button>
    <div id="budget-pop" class="popover" hidden>
      <div class="pop-row"><label for="budget-limit">Limit</label><input id="budget-limit" type="number" value="150"><span>KB</span></div>
      <div id="budget-detail" class="pop-detail"></div>
    </div>
  </div>
</div>
