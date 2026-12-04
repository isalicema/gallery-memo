(() => {
  const key = 'gallery-memo-theme';
  const root = document.documentElement;
  try {
    if (localStorage.getItem(key) === 'museum') root.dataset.theme = 'museum';
  } catch {
    // The default theme also works when storage is disabled.
  }

  document.addEventListener('DOMContentLoaded', () => {
    const toggle = document.querySelector('#themeToggle');
    toggle.setAttribute('aria-checked', String(root.dataset.theme === 'museum'));
    toggle.addEventListener('click', () => {
      const museum = root.dataset.theme !== 'museum';
      root.dataset.theme = museum ? 'museum' : 'retro';
      toggle.setAttribute('aria-checked', String(museum));
      try {
        localStorage.setItem(key, root.dataset.theme);
      } catch {
        // Keep the selection for the current page even without storage.
      }
      document.dispatchEvent(new Event('themechange'));
    });
  });
})();
