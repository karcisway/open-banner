<!-- Markup only — engine.js's confirmDialog() drives visibility/content and
     resolves a promise from these same ids (delete-layer, export-zip
     over-budget, etc. all share this one dialog). -->
<div id="modal-overlay" hidden>
  <div id="modal" role="alertdialog" aria-labelledby="modal-title" aria-describedby="modal-body">
    <h3 id="modal-title">Confirmation</h3>
    <p id="modal-body">Please confirm this action.</p>
    <div id="modal-actions">
      <button class="btn small" id="modal-cancel">Cancel</button>
      <button class="btn small confirm" id="modal-confirm">Delete</button>
    </div>
  </div>
</div>
