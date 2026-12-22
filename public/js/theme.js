// Runs before first paint so the saved theme does not flash. Dark is the default.
(function () {
  var theme = 'dark';
  try {
    if (localStorage.getItem('kanso-theme') === 'light') theme = 'light';
  } catch (e) {
    // Storage can be blocked. Keep the dark default.
  }
  document.documentElement.setAttribute('data-theme', theme);
})();
