<!-- The code surface is wired by engine.js so visual edits and code edits share
     the same state, emitter, save path, and live iframe. -->
<div id="code-overlay" hidden>
  <div id="code-modal" role="dialog" aria-modal="true" aria-labelledby="code-title">
    <header class="code-head">
      <div>
        <h2 id="code-title">Code lab</h2>
        <p>Run small JavaScript edits against the active creative.</p>
      </div>
      <button class="btn small" id="code-close" aria-label="Close code lab">×</button>
    </header>
    <div class="code-grid">
      <aside class="code-api">
        <div class="code-kicker">Browser bridge</div>
        <p>Changes are live in the preview. Save when you want to write them to disk.</p>
        <dl>
          <div><dt>ob.text(sel, html)</dt><dd>replace a layer's contents</dd></div>
          <div><dt>ob.css(sel, props)</dt><dd>set position / z-index</dd></div>
          <div><dt>ob.patch(state)</dt><dd>merge animation state</dd></div>
          <div><dt>ob.select(sel)</dt><dd>focus a layer</dd></div>
          <div><dt>await ob.save()</dt><dd>persist the active file</dd></div>
          <div><dt>ob.inspect(sel)</dt><dd>read box + computed style</dd></div>
        </dl>
        <p class="code-note">The same API is exposed as <code>window.openBanner</code> for DevTools snippets.</p>
      </aside>
      <div class="code-main">
        <textarea id="code-editor" spellcheck="false" aria-label="JavaScript editor"></textarea>
        <div class="code-actions">
          <button class="btn small primary" id="code-run">▶ Run code</button>
          <button class="btn small" id="code-reset">Reset example</button>
          <span id="code-status" role="status">Ready</span>
        </div>
        <pre id="code-output" aria-live="polite">Output will appear here.</pre>
      </div>
    </div>
  </div>
</div>
