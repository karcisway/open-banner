<div class="section in">
  <h3>Animation in</h3>
  <div class="field-row"><label for="in-preset">Preset</label><select id="in-preset"></select></div>
  <div class="field-row"><label for="in-delay">Start</label><input type="number" id="in-delay" step="50" value="0"><span class="unit">ms</span></div>
  <div class="field-row"><label for="in-duration">Duration</label><input type="number" id="in-duration" step="50" value="600"><span class="unit">ms</span></div>
  <div class="field-row"><label for="in-ease">Easing</label>
    <select id="in-ease">
      <option value="ease-out">ease-out</option>
      <option value="ease-in-out">ease-in-out</option>
      <option value="cubic-bezier(.2,1.4,.4,1)">overshoot</option>
      <option value="linear">linear</option>
    </select>
  </div>
  <div id="in-knobs"></div>
</div>
