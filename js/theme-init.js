// Runs before first paint (plain script, CSP-safe) so dark mode never flashes light.
(function () {
  var t = null;
  try { t = localStorage.getItem('studio-theme'); } catch (e) { /* storage blocked */ }
  if (!t) t = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  document.documentElement.setAttribute('data-theme', t);
})();
