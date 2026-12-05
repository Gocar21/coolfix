// Runs before the page draws, so a collapsed sidebar doesn't flash open on load.
try {
  if (localStorage.getItem('coolfix:sidebar') === 'collapsed') document.documentElement.classList.add('sb-collapsed');
} catch (e) { /* storage blocked */ }
