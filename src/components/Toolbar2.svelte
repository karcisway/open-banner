<!-- Markup only — behavior wired against these ids by engine.js's initEngine(). -->
<div id="toolbar2">
  <button class="btn small primary" id="save-disk-btn">💾 Save to disk</button>
  <label style="color:var(--dim);display:flex;align-items:center;gap:4px">
    <input type="checkbox" id="save-siblings"> all sizes in folder
  </label>
  <button class="btn small" id="export-zip-btn">⬇ Export ad (.zip, ready to upload)</button>
  <button class="btn small" id="download-html-btn">⬇ Standalone HTML</button>
  <button class="btn small" id="export-project-btn">⬇ Project (.json)</button>
  <button class="btn small" id="load-disk-btn">📂 Load project</button>
  <button class="btn small" id="shot-btn">📸 Screenshot</button>
  <button class="btn small code-trigger" id="code-btn">〈/〉 Code lab</button>
  <span style="width:1px;height:20px;background:var(--border)"></span>
  <button class="btn small" id="add-text-btn">＋ Text</button>
  <button class="btn small" id="add-button-btn">＋ Button</button>
  <button class="btn small" id="add-image-btn">＋ Image</button>
  <input type="file" id="add-image-input" accept="image/*,video/mp4,video/webm" hidden>
  <button class="btn small" id="delete-el-btn">🗑 Delete layer</button>
  <span id="save-status"></span>
  <div class="spacer"></div>
  <span class="hint" style="padding:0">Double-click text on the canvas to edit it in place.</span>
</div>
