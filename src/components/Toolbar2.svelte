<script>
  import NotificationPopover from './NotificationPopover.svelte'
</script>

<div id="toolbar2">
  <div class="toolbar-cluster primary-actions">
    <button class="btn small primary" id="save-disk-btn"><span class="tool-glyph">↓</span> Save</button>
    <NotificationPopover />
  </div>
  <span id="mode-label" class="mode-label" aria-label="Storage mode"></span>
  <div class="toolbar-cluster export-actions">
    <span class="toolbar-label">Export</span>
    <button class="btn small" id="export-zip-btn"><span class="tool-glyph">↧</span> Ad zip</button>
    <button class="btn small" id="download-html-btn">HTML</button>
    <button class="btn small" id="export-project-btn">Project</button>
  </div>
  <div class="toolbar-cluster project-actions">
    <button class="btn small" id="load-disk-btn"><span class="tool-glyph">↥</span> Open</button>
    <button class="btn small" id="shot-btn"><span class="tool-glyph">▣</span> Capture</button>
    <button class="btn small" id="validate-btn" title="Check paused animation boundaries, random states, text spacing, safe frame margins, stable bboxes, cropping, and the final stop frame"><span class="tool-glyph">✓</span> Quality check</button>
    <span id="quality-badge" class="quality-badge pending" role="status" aria-live="polite" title="Quality check runs on every saved/exported creative">
      <span class="quality-dot" aria-hidden="true"></span><span id="quality-label">QC pending</span>
    </span>
    <button class="btn small code-trigger" id="code-btn">&lt;/&gt; Code lab</button>
  </div>
  <span class="toolbar-divider"></span>
  <div class="toolbar-cluster add-actions">
    <span class="toolbar-label">Insert</span>
    <button class="btn small" id="add-text-btn"><span class="insert-glyph">T</span> Text</button>
    <button class="btn small" id="add-button-btn"><span class="insert-glyph">▭</span> Button</button>
    <button class="btn small" id="add-image-btn"><span class="insert-glyph">▧</span> Image</button>
  </div>
  <input type="file" id="add-image-input" accept="image/*,video/mp4,video/webm" hidden>
  <button class="btn small danger-ghost" id="delete-el-btn"><span class="tool-glyph">×</span> Delete</button>
  <label class="toolbar-check">
    <input type="checkbox" id="save-siblings"> sync all sizes
  </label>
  <div class="spacer"></div>
  <span class="hint toolbar-hint" style="padding:0">Double-click text to edit</span>
</div>
