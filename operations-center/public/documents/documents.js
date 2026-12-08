'use strict';

(() => {
  const STORAGE_KEY = 'yunhop_docs_theme';
  const root = document.documentElement;
  const params = new URLSearchParams(location.search);
  const urlTheme = params.get('theme');

  function getSavedTheme() {
    if (urlTheme === 'dark' || urlTheme === 'light') return urlTheme;
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved === 'dark' || saved === 'light') return saved;
    } catch { /* Ignore storage restrictions. */ }
    return null;
  }

  function currentEffectiveTheme() {
    const attr = root.getAttribute('data-theme');
    if (attr === 'dark' || attr === 'light') return attr;
    return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }

  function applyTheme(theme) {
    if (theme === 'dark' || theme === 'light') root.setAttribute('data-theme', theme);
    else root.removeAttribute('data-theme');
  }

  applyTheme(getSavedTheme());

  const toggle = document.getElementById('theme-toggle');
  if (toggle) {
    toggle.addEventListener('click', () => {
      const next = currentEffectiveTheme() === 'dark' ? 'light' : 'dark';
      applyTheme(next);
      try { localStorage.setItem(STORAGE_KEY, next); } catch { /* Ignore storage restrictions. */ }
    });
  }

  if (typeof lucide !== 'undefined' && lucide && typeof lucide.createIcons === 'function') {
    lucide.createIcons();
  }
})();
