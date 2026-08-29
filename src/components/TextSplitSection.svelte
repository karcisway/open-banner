<div class="section" id="text-section" style="display:none">
  <h3>Split text into layers</h3>
  <div class="row">
    <button class="btn small" id="split-lines-btn">Split lines</button>
    <button class="btn small" id="split-words-btn">Split words</button>
    <button class="btn small" id="unsplit-btn" style="display:none">Unsplit</button>
  </div>
  <div class="hint">Each line or word becomes its own layer with its own track, so you can reveal them one by one.</div>
  <div class="field-row"><label for="stagger-preset">Reveal</label><select id="stagger-preset"></select></div>
  <div class="field-row"><label for="stagger-start">Start</label><input type="number" id="stagger-start" step="50" value="200"><span class="unit">ms</span></div>
  <div class="field-row"><label for="stagger-step">Step</label><input type="number" id="stagger-step" step="10" value="120"><span class="unit">ms</span></div>
  <div class="field-row"><label for="stagger-duration">Duration</label><input type="number" id="stagger-duration" step="50" value="500"><span class="unit">ms</span></div>
  <div class="row">
    <button class="btn small primary" id="stagger-btn">Stagger the parts</button>
    <button class="btn small" id="stagger-clear-btn">Clear theirs</button>
  </div>
</div>
