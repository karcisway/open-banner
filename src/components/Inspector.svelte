<script>
  import PositionSection from './PositionSection.svelte'
  import AnimInSection from './AnimInSection.svelte'
  import AnimOutSection from './AnimOutSection.svelte'
  import AnimAmbSection from './AnimAmbSection.svelte'
  import TextSplitSection from './TextSplitSection.svelte'
  import ImageSection from './ImageSection.svelte'
  import GenerateArtSection from './GenerateArtSection.svelte'
  import ScreenshotSection from './ScreenshotSection.svelte'
  import EmittedCssSection from './EmittedCssSection.svelte'
</script>

<div id="inspector">
  <h3>Selection</h3>
  <div id="sel-empty" class="empty-hint">Click a layer on the canvas or in the timeline. A click selects the whole layer group — hold <b>Alt</b> to reach a child inside it, or use the child buttons that appear. Double-click text to edit it, arrows nudge, Shift+arrows nudge further. Position, z-index and animation edits are scoped to the breakpoint you're previewing.</div>
  <div id="sel-panel" style="display:none">
    <div id="sel-nav">
      <button class="btn small" id="sel-parent" style="display:none">▲ Parent</button>
      <button class="btn small" id="group-btn" style="display:none">Group</button>
      <button class="btn small" id="ungroup-btn" style="display:none">Ungroup</button>
      <span id="sel-children" style="display:none;gap:6px;flex-wrap:wrap"></span>
    </div>
    <div id="sel-tag"></div>

    <PositionSection />
    <AnimInSection />
    <AnimOutSection />
    <AnimAmbSection />
    <TextSplitSection />
    <ImageSection />

    <div class="row"><button class="btn small" id="reset-el">Reset this element</button></div>
  </div>

  <GenerateArtSection />
  <ScreenshotSection />
  <EmittedCssSection />
</div>
