(() => {
  'use strict';
  const byId = id => document.getElementById(id);
  const menu = byId('menu-dialog');
  const search = byId('search-dialog');
  const query = byId('query');
  const results = byId('search-results');
  const desktopNav = document.querySelector('.sidebar .toc');
  menu.querySelector('.mobile-nav').append(desktopNav.cloneNode(true));
  const tocLinks = [...document.querySelectorAll('.toc a')];
  const sections = [...document.querySelectorAll('[data-nav]')];
  const tabs = [...document.querySelectorAll('#client-tabs [role="tab"]')];

  function selectTab(tab) {
    for (const item of tabs) {
      const selected = item === tab;
      const panel = byId(item.getAttribute('aria-controls'));
      item.setAttribute('aria-selected', String(selected));
      item.tabIndex = selected ? 0 : -1;
      panel.hidden = !selected;
      panel.setAttribute('role', 'tabpanel');
      panel.setAttribute('aria-labelledby', item.id);
      panel.tabIndex = 0;
    }
  }
  for (const tab of tabs) {
    tab.addEventListener('click', () => selectTab(tab));
    tab.addEventListener('keydown', event => {
      const i = tabs.indexOf(tab);
      const choices = { ArrowRight: (i + 1) % tabs.length, ArrowLeft: (i + tabs.length - 1) % tabs.length, Home: 0, End: tabs.length - 1 };
      if (!Object.hasOwn(choices, event.key)) return;
      event.preventDefault();
      const next = tabs[choices[event.key]];
      selectTab(next);
      next.focus();
    });
  }
  selectTab(tabs[0]);

  let raf = 0;
  function updateNav() {
    raf = 0;
    const cutoff = document.querySelector('.masthead').offsetHeight + 38;
    let active = sections[0];
    for (const section of sections) {
      if (section.getBoundingClientRect().top > cutoff) break;
      active = section;
    }
    if (window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 2) active = sections.at(-1);
    for (const link of tocLinks) {
      if (link.hash === '#' + active.id) link.setAttribute('aria-current', 'location');
      else link.removeAttribute('aria-current');
    }
  }
  function scheduleNav() {
    if (!raf) raf = requestAnimationFrame(updateNav);
  }
  window.addEventListener('scroll', scheduleNav, { passive: true });
  window.addEventListener('resize', () => {
    if (menu.open && window.innerWidth > 950) menu.close();
    scheduleNav();
  });

  function reveal(target) {
    const panel = target.closest('.client-panel');
    if (panel) selectTab(tabs.find(tab => tab.getAttribute('aria-controls') === panel.id));
    const details = target.closest('details');
    if (details) details.open = true;
  }
  function restoreHash() {
    const target = byId(location.hash.slice(1));
    if (target) {
      if (menu.open) menu.close();
      if (search.open) search.close();
      reveal(target);
      target.scrollIntoView({ block: 'start' });
    }
    scheduleNav();
  }
  window.addEventListener('hashchange', restoreHash);
  window.addEventListener('pageshow', scheduleNav);
  document.addEventListener('click', event => {
    const link = event.target.closest('a[href^="#"]');
    if (!link || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    const target = byId(link.hash.slice(1));
    if (!target) return;
    const dialog = link.closest('dialog');
    if (dialog) dialog.close();
    reveal(target);
    if (dialog) {
      if (!target.hasAttribute('tabindex')) target.tabIndex = -1;
      target.focus({ preventScroll: true });
    }
    if (location.hash === link.hash) target.scrollIntoView({ block: 'start' });
    scheduleNav();
  });

  byId('open-menu').addEventListener('click', () => {
    menu.showModal();
    (menu.querySelector('[aria-current]') || menu.querySelector('a')).focus();
  });
  for (const dialog of [menu, search]) {
    dialog.querySelector('[data-close]').addEventListener('click', () => dialog.close());
    dialog.addEventListener('click', event => {
      if (event.target !== dialog) return;
      const { left, right, top, bottom } = dialog.getBoundingClientRect();
      if (event.clientX < left || event.clientX > right || event.clientY < top || event.clientY > bottom) dialog.close();
    });
  }

  // A local file path or a console session URL is not a shareable documentation link.
  if (location.protocol === 'file:') {
    byId('local-files-note').hidden = false;
    for (const link of document.querySelectorAll('.ai-files .resource-file')) {
      link.removeAttribute('download');
      link.lastElementChild.classList.replace('i-download', 'i-arrow-up-right');
    }
  } else if (location.protocol === 'https:' && (location.hostname === 'yunhop.cc' || location.hostname.endsWith('.yunhop.cc')) && !location.username && !location.password) {
    const directory = new URL('.', location.href);
    const files = ['ai-reference-file', 'ai-recipes-file'].map(id => new URL(byId(id).getAttribute('href'), directory).href);
    byId('ai-materials').textContent = ['请先阅读以下两份资料：', ...files, '如果打不开，请提醒我上传同名文件。'].join('\n');
  }
  const normal = text => text.normalize('NFKC').toLowerCase().trim();
  const topics = [...document.querySelectorAll('[data-entry]')].map(el => {
    const ownContent = el.cloneNode(true);
    ownContent.querySelectorAll('[data-entry]').forEach(child => child.remove());
    return { id: el.id, name: el.dataset.entry, title: normal(el.dataset.entry), keys: normal(el.dataset.keywords || ''), text: normal(ownContent.textContent) };
  });
  function resultIcon(name) {
    const icon = document.createElement('i');
    icon.className = 'ic i-' + name;
    icon.setAttribute('aria-hidden', 'true');
    return icon;
  }
  function renderResults() {
    const terms = normal(query.value).split(/\s+/).filter(Boolean);
    let found;
    if (terms.length) {
      found = topics.map(topic => {
        const scores = terms.map(t => topic.title.includes(t) ? 6 : topic.keys.includes(t) ? 3 : topic.text.includes(t) ? 1 : 0);
        return { topic, score: scores.includes(0) ? 0 : scores.reduce((a, b) => a + b, 0) };
      }).filter(row => row.score > 0).sort((a, b) => b.score - a.score).map(row => row.topic);
    } else {
      found = topics.filter(topic => ['key', 'cherry', 'chatbox', 'cc-switch', 'ai-guide', 'software-guides', 'faq'].includes(topic.id));
    }
    const items = found.map(topic => {
      const li = document.createElement('li');
      const link = document.createElement('a');
      link.href = '#' + topic.id;
      link.append(resultIcon('book-open'), document.createTextNode(topic.name), resultIcon('arrow-right'));
      li.append(link);
      return li;
    });
    results.replaceChildren(...items);
    byId('search-status').textContent = !terms.length ? '常查主题' : found.length ? '找到 ' + found.length + ' 个相关主题' : '没有匹配的主题。试试软件名或报错数字。';
  }
  function openSearch() {
    if (menu.open) menu.close();
    if (!search.open) search.showModal();
    renderResults();
    query.focus();
  }
  byId('open-search').addEventListener('click', openSearch);
  search.addEventListener('close', () => { query.value = ''; });
  search.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !event.isComposing) {
      event.preventDefault();
      search.close();
    }
  });
  query.addEventListener('input', renderResults);
  query.addEventListener('keydown', event => {
    if (event.isComposing || event.keyCode === 229) return;
    const first = results.querySelector('a');
    if (!first) return;
    if (event.key === 'Enter' || event.key === 'ArrowDown') {
      event.preventDefault();
      if (event.key === 'Enter') first.click(); else first.focus();
    }
  });
  document.addEventListener('keydown', event => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
      event.preventDefault();
      openSearch();
    }
  });

  let noticeTimer;
  function notify(message) {
    clearTimeout(noticeTimer);
    byId('notice').textContent = message;
    noticeTimer = setTimeout(() => { byId('notice').textContent = ''; }, 3200);
  }
  async function copyText(source) {
    const text = source.textContent.trim();
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Selecting the real sample also leaves a manual fallback in file previews and sandboxed embeds.
      const selection = window.getSelection();
      const range = document.createRange();
      range.selectNodeContents(source);
      selection.removeAllRanges();
      selection.addRange(range);
      try {
        if (document.execCommand('copy')) {
          selection.removeAllRanges();
          return true;
        }
      } catch { /* The selected text can still be copied by hand. */ }
      return false;
    }
  }
  document.addEventListener('click', async event => {
    const button = event.target.closest('button[data-copy]');
    if (!button) return;
    const success = await copyText(byId(button.dataset.copy));
    notify(success ? '已复制到剪贴板' : '已选中文本，请手动复制。');
  });
  let printed = [];
  window.addEventListener('beforeprint', () => {
    printed = [...document.querySelectorAll('details:not([open])')];
    printed.forEach(d => { d.open = true; });
  });
  window.addEventListener('afterprint', () => {
    printed.forEach(d => { d.open = false; });
    printed = [];
  });
  document.documentElement.classList.add('enhanced');
  if (location.hash) restoreHash(); else updateNav();
})();
