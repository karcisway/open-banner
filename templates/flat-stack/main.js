(() => {
  const ad = document.querySelector('#ad')
  if (!ad) return
  ad.addEventListener('click', () => {
    if (typeof window.exitClick === 'function') window.exitClick()
  })
})()
