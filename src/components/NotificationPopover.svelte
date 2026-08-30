<script>
  import { onMount } from 'svelte'

  let anchor
  let source
  let open = false
  let message = ''
  let kind = ''
  let lastSignature = ''
  let dismissTimer
  let updatedAt = ''

  $: triggerLabel = !message
    ? 'Activity'
    : kind === 'bad'
      ? 'Attention'
      : kind === 'neutral'
        ? 'Working'
        : 'Updated'

  $: notificationTitle = kind === 'bad'
    ? 'Needs attention'
    : kind === 'neutral'
      ? 'In progress'
      : 'Latest update'

  function readSource() {
    const nextMessage = source?.textContent?.trim() || ''
    if (!nextMessage) return

    const nextKind = source.classList.contains('bad')
      ? 'bad'
      : source.classList.contains('ok')
        ? 'ok'
        : 'neutral'
    const signature = `${nextKind}:${nextMessage}`
    if (signature === lastSignature) return

    lastSignature = signature
    message = nextMessage
    kind = nextKind
    updatedAt = 'Just now'
    open = true

    clearTimeout(dismissTimer)
    dismissTimer = setTimeout(() => { open = false }, 5200)
  }

  function toggle() {
    open = !open
    if (open) {
      clearTimeout(dismissTimer)
      dismissTimer = setTimeout(() => { open = false }, 7200)
    }
  }

  function dismiss() {
    open = false
    clearTimeout(dismissTimer)
  }

  onMount(() => {
    const observer = new MutationObserver(readSource)
    observer.observe(source, {
      childList: true,
      characterData: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['class'],
    })

    const onDocumentPointerDown = (event) => {
      if (!anchor?.contains(event.target)) dismiss()
    }
    const onKeydown = (event) => {
      if (event.key === 'Escape') dismiss()
    }

    document.addEventListener('pointerdown', onDocumentPointerDown)
    document.addEventListener('keydown', onKeydown)
    readSource()

    return () => {
      observer.disconnect()
      clearTimeout(dismissTimer)
      document.removeEventListener('pointerdown', onDocumentPointerDown)
      document.removeEventListener('keydown', onKeydown)
    }
  })
</script>

<div class="notification-anchor" bind:this={anchor}>
  <button
    class="notification-trigger"
    class:has-message={Boolean(message)}
    class:bad={kind === 'bad'}
    class:working={kind === 'neutral'}
    type="button"
    aria-label="Open latest editor notification"
    aria-controls="status-popover"
    aria-expanded={open}
    title="Open latest editor notification"
    onclick={toggle}
  >
    <span class="notification-orb" aria-hidden="true"><span></span></span>
    <span class="notification-trigger-label">{triggerLabel}</span>
    <span class="notification-chevron" aria-hidden="true">⌄</span>
  </button>

  {#if open && message}
    <div id="status-popover" class="popover notification-popover" class:bad={kind === 'bad'} role="status" aria-live="polite">
      <div class="notification-head">
        <div class="notification-heading">
          <span class="notification-pip" aria-hidden="true"></span>
          <span>{notificationTitle}</span>
        </div>
        <button class="notification-close" type="button" aria-label="Dismiss notification" onclick={dismiss}>×</button>
      </div>
      <p class="notification-message">{message}</p>
      <div class="notification-foot">
        <span>{updatedAt}</span>
        <span>Dismisses automatically</span>
      </div>
    </div>
  {/if}

  <!-- Engine actions write here; the component mirrors it into the popover. -->
  <span bind:this={source} id="save-status" class="notification-source" role="status" aria-live="polite"></span>
</div>
