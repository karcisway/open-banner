<script>
  import { onMount } from 'svelte'

  const themes = [
    { id: 'graphite', label: 'Graphite', note: 'Balanced dark workspace' },
    { id: 'light', label: 'Light', note: 'Bright studio canvas' },
    { id: 'contrast', label: 'High contrast', note: 'Sharper separation' },
  ]

  let theme = 'graphite'
  let themeOpen = false

  function applyTheme(nextTheme) {
    theme = nextTheme
    document.documentElement.dataset.theme = nextTheme
    localStorage.setItem('open-banner-theme', nextTheme)
    themeOpen = false
  }

  onMount(() => {
    const saved = localStorage.getItem('open-banner-theme')
    if (themes.some((item) => item.id === saved)) applyTheme(saved)
    else document.documentElement.dataset.theme = theme
  })
</script>

<div id="toolbar">
  <div id="brand" aria-label="Open Banner">
    <span class="brand-mark" aria-hidden="true">ob</span>
    <span class="brand-name">Open<span>Banner</span></span>
  </div>
  <div class="menu-anchor">
    <button class="btn toolbar-menu-button" id="load-btn"><span class="tool-glyph">↥</span> Load <span class="chevron">⌄</span></button>
    <div id="load-menu" class="popover" hidden></div>
  </div>
  <div id="sizes"></div>
  <div class="spacer"></div>
  <div id="bp-badge" class="default">default</div>
  <div class="menu-anchor">
    <button id="budget-ring" title="What an export would ship, against the limit — click for the breakdown">
      <svg viewBox="0 0 36 36" aria-hidden="true">
        <circle class="track" cx="18" cy="18" r="15.5"></circle>
        <circle class="fill" cx="18" cy="18" r="15.5"></circle>
      </svg>
      <span id="budget-pct">—</span>
    </button>
    <div id="budget-pop" class="popover" hidden>
      <div class="pop-row"><label for="budget-limit">Limit</label><input id="budget-limit" type="number" value="150"><span>KB</span></div>
      <div id="budget-detail" class="pop-detail"></div>
    </div>
  </div>
  <div class="menu-anchor theme-anchor">
    <button class="btn icon-button" id="theme-btn" title="Change workspace theme" aria-label="Change workspace theme" aria-expanded={themeOpen} onclick={() => themeOpen = !themeOpen}>
      <span class="theme-swatch" aria-hidden="true"></span>
    </button>
    {#if themeOpen}
      <div class="popover theme-popover">
        <div class="pop-head">Workspace theme</div>
        {#each themes as item}
          <button class:chosen={theme === item.id} class="theme-option" onclick={() => applyTheme(item.id)}>
            <span class="theme-option-swatch {item.id}" aria-hidden="true"></span>
            <span><strong>{item.label}</strong><small>{item.note}</small></span>
            {#if theme === item.id}<span class="theme-check" aria-hidden="true">✓</span>{/if}
          </button>
        {/each}
      </div>
    {/if}
  </div>
</div>
