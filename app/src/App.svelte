<script>
  import { onMount } from 'svelte'
  import { initEngine } from './lib/engine.js'
  import Toolbar from './components/Toolbar.svelte'
  import Toolbar2 from './components/Toolbar2.svelte'
  import LeftRail from './components/LeftRail.svelte'
  import CanvasStage from './components/CanvasStage.svelte'
  import Inspector from './components/Inspector.svelte'
  import TimelinePanel from './components/TimelinePanel.svelte'
  import ConfirmModal from './components/ConfirmModal.svelte'
  import CodePanel from './components/CodePanel.svelte'

  onMount(() => {
    initEngine()
  })
</script>

<div id="app">
  <Toolbar />
  <Toolbar2 />

  <div id="main">
    <LeftRail />
    <CanvasStage />
    <Inspector />
  </div>

  <TimelinePanel />
</div>
<input type="hidden" id="ad-path" value="/google-ads/open-banner/templates/editorial-split/300x250.html">
<input type="file" id="project-file-input" accept="application/json" style="display:none">
<input type="file" id="asset-file-input" accept="image/*,video/*" style="display:none">

<ConfirmModal />
<CodePanel />
