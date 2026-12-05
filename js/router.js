// Hash routes: #/dashboard, #/calendar, #/daily ...
export function currentRoute() {
  return location.hash.replace(/^#\/?/, '').split(/[?/]/)[0] || 'dashboard';
}

export function navigate(hash) {
  if (location.hash === hash) window.dispatchEvent(new HashChangeEvent('hashchange'));
  else location.hash = hash;
}
