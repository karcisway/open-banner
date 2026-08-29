<div class="section">
  <h3>Generate art (ChatGPT via OAuth)</h3>
  <div class="field-row"><textarea id="gen-prompt" placeholder="full-bleed flat vector illustration, ..."></textarea></div>
  <div class="field-row"><label for="gen-out">Out path</label><input type="text" id="gen-out" placeholder="assets/generated.png"></div>
  <div class="field-row"><label for="gen-size">Size</label>
    <select id="gen-size">
      <option value="1024x1024">1024×1024</option>
      <option value="1536x1024">1536×1024 wide</option>
      <option value="1024x1536">1024×1536 tall</option>
      <option value="auto">auto</option>
    </select>
  </div>
  <div class="field-row"><label for="gen-quality">Quality</label>
    <select id="gen-quality"><option value="low">low</option><option value="medium" selected>medium</option><option value="high">high</option></select>
  </div>
  <div class="field-row"><label for="gen-bg">Background</label>
    <select id="gen-bg"><option value="auto">auto</option><option value="opaque">opaque</option><option value="transparent">transparent</option></select>
  </div>
  <div class="row">
    <button class="btn small primary" id="gen-btn">Generate</button>
    <button class="btn small" id="gen-use-btn" disabled>Use for selected image</button>
  </div>
  <div id="gen-status"></div>
</div>
