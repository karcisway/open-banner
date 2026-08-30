<script>
  import { onMount } from 'svelte'
  import { disposeEngine, initEngine } from './lib/engine.js'
  import Toolbar from './components/Toolbar.svelte'
  import Toolbar2 from './components/Toolbar2.svelte'
  import LeftRail from './components/LeftRail.svelte'
  import CanvasStage from './components/CanvasStage.svelte'
  import Inspector from './components/Inspector.svelte'
  import TimelinePanel from './components/TimelinePanel.svelte'
  import ConfirmModal from './components/ConfirmModal.svelte'
  import CodePanel from './components/CodePanel.svelte'

  if (import.meta.hot && !import.meta.hot.data.engineUpdateListener) {
    const restartEngine = () => {
      clearTimeout(import.meta.hot.data.engineRestartTimer)
      import.meta.hot.data.engineRestartTimer = setTimeout(() => {
        disposeEngine()
        initEngine({ bootstrap: false })
      }, 80)
    }
    import.meta.hot.data.engineUpdateListener = restartEngine
    import.meta.hot.on('open-banner:svelte-update', restartEngine)
  }

  onMount(() => {
    const firstMount = !import.meta.hot?.data.engineMounted
    initEngine({ bootstrap: firstMount })
    if (import.meta.hot) import.meta.hot.data.engineMounted = true
    return () => disposeEngine()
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
<input type="hidden" id="ad-path" value="/templates/editorial-split/300x250.html">
<input type="file" id="project-file-input" accept="application/json" style="display:none">
<input type="file" id="asset-file-input" accept="image/*,video/*" style="display:none">

<ConfirmModal />
<CodePanel />
