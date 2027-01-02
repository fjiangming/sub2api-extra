(() => {
  'use strict';

  const THEME_KEY = 'yunhop_docs_theme';
  const root = document.documentElement;
  const byId = id => document.getElementById(id);

  // 1. Theme toggle & system sync
  const themeMeta = document.querySelector('meta[name="theme-color"]');
  const urlTheme = new URLSearchParams(location.search).get('theme');

  function effectiveTheme() {
    const attr = root.getAttribute('data-theme');
    if (attr === 'dark' || attr === 'light') return attr;
    return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  function syncThemeMeta() {
    if (themeMeta) themeMeta.setAttribute('content', effectiveTheme() === 'dark' ? '#080e1a' : '#f8fafc');
  }
  function applyTheme(theme) {
    if (theme === 'dark' || theme === 'light') root.setAttribute('data-theme', theme);
    else root.removeAttribute('data-theme');
    syncThemeMeta();
  }
  (() => {
    if (urlTheme === 'dark' || urlTheme === 'light') {
      applyTheme(urlTheme);
      return;
    }
    try {
      const saved = localStorage.getItem(THEME_KEY);
      if (saved === 'dark' || saved === 'light') applyTheme(saved);
      else syncThemeMeta();
    } catch {
      syncThemeMeta();
    }
  })();

  const themeToggle = byId('theme-toggle');
  if (themeToggle) {
    themeToggle.addEventListener('click', () => {
      const next = effectiveTheme() === 'dark' ? 'light' : 'dark';
      applyTheme(next);
      try { localStorage.setItem(THEME_KEY, next); } catch { /* ignore */ }
    });
  }
  if (window.matchMedia) {
    window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', syncThemeMeta);
  }

  // Platform shortcut hint
  const searchKbd = byId('search-kbd');
  const openSearchBtn = byId('open-search');
  if (searchKbd && /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent || '')) {
    searchKbd.textContent = '⌘K';
    if (openSearchBtn) openSearchBtn.title = '搜索教程 (⌘K)';
  }

  // 2. Reusable Accessible Tab Group Helper
  function setupTabs(containerId, { onSelect } = {}) {
    const container = byId(containerId);
    if (!container) return { tabs: [], selectByPanelId: () => {} };
    const tabs = [...container.querySelectorAll('[role="tab"]')];
    function select(tab) {
      if (!tab) return;
      for (const item of tabs) {
        const selected = item === tab;
        const panel = byId(item.getAttribute('aria-controls'));
        item.setAttribute('aria-selected', String(selected));
        item.tabIndex = selected ? 0 : -1;
        if (panel) {
          panel.hidden = !selected;
          panel.setAttribute('role', 'tabpanel');
          panel.setAttribute('aria-labelledby', item.id);
        }
      }
      if (onSelect) onSelect(tab);
    }
    for (const tab of tabs) {
      tab.addEventListener('click', () => select(tab));
      tab.addEventListener('keydown', event => {
        const i = tabs.indexOf(tab);
        const map = {
          ArrowRight: (i + 1) % tabs.length,
          ArrowDown: (i + 1) % tabs.length,
          ArrowLeft: (i + tabs.length - 1) % tabs.length,
          ArrowUp: (i + tabs.length - 1) % tabs.length,
          Home: 0,
          End: tabs.length - 1
        };
        if (!Object.hasOwn(map, event.key)) return;
        event.preventDefault();
        const next = tabs[map[event.key]];
        select(next);
        next.focus();
      });
    }
    select(tabs[0]);
    return {
      tabs,
      select,
      selectByPanelId(panelId) {
        const match = tabs.find(t => t.getAttribute('aria-controls') === panelId);
        if (match) select(match);
      }
    };
  }

  // 3. Three-Step Walkthrough Wizard & Expand-All Mode
  const wizardStage = byId('wizard-stage');
  const stepPanes = [...document.querySelectorAll('[data-step-pane]')];
  const modeBtns = [...document.querySelectorAll('[data-walk-mode]')];
  let navReady = false;
  let walkMode = 'wizard';
  let currentStepId = 'key';

  const stepTabs = setupTabs('step-switcher', {
    onSelect(tab) {
      currentStepId = tab.getAttribute('aria-controls');
      if (walkMode === 'all') {
        for (const p of stepPanes) p.hidden = false;
      }
      if (navReady) syncSidebarHighlight();
    }
  });

  function setWalkMode(mode) {
    walkMode = mode;
    if (wizardStage) wizardStage.setAttribute('data-mode', mode);
    for (const btn of modeBtns) {
      btn.setAttribute('aria-pressed', String(btn.dataset.walkMode === mode));
    }
    if (mode === 'all') {
      for (const pane of stepPanes) pane.hidden = false;
    } else {
      stepTabs.selectByPanelId(currentStepId);
    }
  }
  for (const btn of modeBtns) {
    btn.addEventListener('click', () => setWalkMode(btn.dataset.walkMode));
  }
  document.addEventListener('click', event => {
    const gotoBtn = event.target.closest('[data-goto-step]');
    if (!gotoBtn) return;
    const stepId = gotoBtn.dataset.gotoStep;
    stepTabs.selectByPanelId(stepId);
    const section = byId('walkthrough');
    if (section) section.scrollIntoView({ block: 'start', behavior: 'smooth' });
  });

  // 4. Other Tab Workbenches: Chat Clients, CC Switch, Software Directory, Terminal Scripts
  const clientTabs = setupTabs('client-tabs');
  const ccTabs = setupTabs('cc-tabs');
  const appTabs = setupTabs('app-tabs');
  const termCopyBtn = byId('term-copy');
  setupTabs('term-tabs', {
    onSelect(tab) {
      if (!termCopyBtn) return;
      termCopyBtn.dataset.copy = tab.id === 'tab-ps' ? 'ps-sample' : 'bash-sample';
    }
  });

  // 5. FAQ Error Filter Chips
  const faqFilterBtns = [...document.querySelectorAll('[data-faq-filter]')];
  const faqCards = [...document.querySelectorAll('#faq-grid > .faq-card')];
  function applyFaqFilter(filterId) {
    for (const btn of faqFilterBtns) {
      btn.setAttribute('aria-pressed', String(btn.dataset.faqFilter === filterId));
    }
    for (const card of faqCards) {
      const show = filterId === 'all' || card.id === filterId;
      card.hidden = !show;
      card.classList.toggle('is-highlighted', filterId !== 'all' && card.id === filterId);
    }
  }
  for (const btn of faqFilterBtns) {
    btn.addEventListener('click', () => applyFaqFilter(btn.dataset.faqFilter));
  }

  // 6. Left Grouped Sidebar Clone & Bidirectional Scroll Spy + Progress + Back to Top
  const menu = byId('menu-dialog');
  const search = byId('search-dialog');
  const lightbox = byId('lightbox-dialog');
  const lightboxStage = byId('lightbox-stage');
  const lightboxCaption = byId('lightbox-caption');
  const progress = byId('reading-progress');
  const backToTop = byId('back-to-top');
  const currentSectionLabel = byId('current-section-label');

  const sidebarToc = byId('sidebar-toc');
  const mobileNav = menu.querySelector('.mobile-nav');
  const mobileToc = sidebarToc.cloneNode(true);
  mobileToc.removeAttribute('id');
  mobileNav.append(mobileToc);
  const tocLinks = [...document.querySelectorAll('.toc a')];
  const desktopTocLinks = [...sidebarToc.querySelectorAll('a')];
  const sections = [...document.querySelectorAll('[data-nav]')];
  const navTitles = new Map();
  for (const link of desktopTocLinks) {
    if (link.hash) navTitles.set(link.hash.slice(1), link.textContent.replace(/^\d{2}\s*/, '').trim());
  }
  navReady = true;

  let raf = 0;
  let lastActiveId = '';

  function resolveActiveNavId() {
    const header = document.querySelector('.site-header');
    const cutoff = (header ? header.offsetHeight : 60) + 46;
    let active = sections[0];
    for (const sec of sections) {
      if (sec.getBoundingClientRect().top > cutoff) break;
      active = sec;
    }
    const maxScroll = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
    if (maxScroll > 0 && window.scrollY >= maxScroll - 2) active = sections.at(-1);
    if (!active) return 'guide';

    // Bidirectional sync: when scrolling inside #walkthrough, highlight the exact 01/02/03 step!
    if (active.id === 'walkthrough') {
      if (walkMode === 'all') {
        let activeStep = stepPanes[0];
        for (const pane of stepPanes) {
          if (pane.getBoundingClientRect().top > cutoff + 20) break;
          activeStep = pane;
        }
        return activeStep ? activeStep.id : 'key';
      }
      return currentStepId || 'key';
    }
    return active.id;
  }

  function syncSidebarHighlight() {
    const activeId = resolveActiveNavId();
    if (activeId === lastActiveId) return;
    lastActiveId = activeId;
    for (const link of tocLinks) {
      if (link.hash === '#' + activeId) link.setAttribute('aria-current', 'location');
      else link.removeAttribute('aria-current');
    }
    if (currentSectionLabel) {
      currentSectionLabel.textContent = navTitles.get(activeId) || '快速开始';
    }
    const sidebar = document.querySelector('.doc-sidebar');
    const activeDeskLink = desktopTocLinks.find(l => l.hash === '#' + activeId);
    if (sidebar && activeDeskLink && window.innerWidth > 1040) {
      const sBox = sidebar.getBoundingClientRect();
      const lBox = activeDeskLink.getBoundingClientRect();
      if (lBox.top < sBox.top + 20 || lBox.bottom > sBox.bottom - 20) {
        activeDeskLink.scrollIntoView({ block: 'nearest' });
      }
    }
  }

  function updateNav() {
    raf = 0;
    const maxScroll = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
    if (progress) {
      progress.value = maxScroll > 0 ? Math.min(100, Math.max(0, (window.scrollY / maxScroll) * 100)) : 0;
    }
    if (backToTop) backToTop.hidden = window.scrollY < 460;
    syncSidebarHighlight();
  }
  function scheduleNav() {
    if (!raf) raf = requestAnimationFrame(updateNav);
  }
  window.addEventListener('scroll', scheduleNav, { passive: true });
  window.addEventListener('resize', () => {
    if (menu.open && window.innerWidth > 1040) menu.close();
    scheduleNav();
  });
  if (backToTop) {
    backToTop.addEventListener('click', () => window.scrollTo({ top: 0, behavior: 'smooth' }));
  }

  // 7. Smart Anchor Reveal across all Workbenches
  function reveal(target) {
    if (!target) return target;
    const stepPane = target.closest('[data-step-pane]');
    if (stepPane && walkMode === 'wizard') {
      stepTabs.selectByPanelId(stepPane.id);
    }
    const clientPanel = target.closest('.client-panel');
    if (clientPanel) {
      if (walkMode === 'wizard') stepTabs.selectByPanelId('client');
      clientTabs.selectByPanelId(clientPanel.id);
    }
    const ccPanel = target.closest('.sub-tab-panel');
    if (ccPanel) ccTabs.selectByPanelId(ccPanel.id);

    const appPanel = target.closest('.app-panel');
    if (appPanel) appTabs.selectByPanelId(appPanel.id);

    const faqCard = target.closest('.faq-card');
    if (faqCard) {
      if (faqCard.hidden) applyFaqFilter('all');
      for (const card of faqCards) card.classList.toggle('is-highlighted', card === faqCard);
    }
    return target;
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
    const isWizardStep = target.matches('[data-step-pane]') && walkMode === 'wizard';
    if (isWizardStep) {
      event.preventDefault();
      if (location.hash !== link.hash) history.replaceState(null, '', link.hash);
    }
    const scrollTarget = isWizardStep ? (byId('walkthrough') || target) : target;
    scrollTarget.scrollIntoView({ block: 'start' });
    syncSidebarHighlight();
    scheduleNav();
  });

  // 8. Dialog Controls & Image Lightbox
  byId('open-menu').addEventListener('click', () => {
    menu.showModal();
    (menu.querySelector('[aria-current]') || menu.querySelector('a')).focus();
  });
  for (const dialog of [menu, search, lightbox].filter(Boolean)) {
    const closeBtn = dialog.querySelector('[data-close]');
    if (closeBtn) closeBtn.addEventListener('click', () => dialog.close());
    dialog.addEventListener('click', event => {
      if (event.target !== dialog) return;
      const { left, right, top, bottom } = dialog.getBoundingClientRect();
      if (event.clientX < left || event.clientX > right || event.clientY < top || event.clientY > bottom) {
        dialog.close();
      }
    });
  }

  if (lightbox && lightboxStage) {
    document.addEventListener('click', event => {
      const trigger = event.target.closest('a[data-lightbox]');
      if (!trigger || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      const thumb = trigger.querySelector('img');
      const figure = trigger.closest('figure');
      const cap = figure ? figure.querySelector('figcaption') : null;
      const img = document.createElement('img');
      img.src = trigger.getAttribute('href');
      img.alt = thumb ? thumb.alt : '';
      lightboxStage.replaceChildren(img);
      if (lightboxCaption) lightboxCaption.textContent = cap ? cap.textContent.trim() : (img.alt || '');
      lightbox.showModal();
    });
    lightboxStage.addEventListener('click', event => {
      if (event.target === lightboxStage) lightbox.close();
    });
    lightbox.addEventListener('close', () => {
      lightboxStage.replaceChildren();
      if (lightboxCaption) lightboxCaption.textContent = '';
    });
  }

  // 9. Local file / Public YunHop AI reference URL adaptation
  if (location.protocol === 'file:') {
    byId('local-files-note').hidden = false;
    for (const link of document.querySelectorAll('.resource-stack .resource-card')) {
      link.removeAttribute('download');
      link.lastElementChild.classList.replace('i-download', 'i-arrow-up-right');
    }
  } else if (
    location.protocol === 'https:' &&
    (location.hostname === 'yunhop.cc' || location.hostname.endsWith('.yunhop.cc')) &&
    !location.username &&
    !location.password
  ) {
    const directory = new URL('.', location.href);
    const files = ['ai-reference-file', 'ai-recipes-file'].map(id => new URL(byId(id).getAttribute('href'), directory).href);
    byId('ai-materials').textContent = ['请先阅读以下两份资料：', ...files, '如果打不开，请提醒我上传同名文件。'].join('\n');
  }

  // 10. Command Palette Search
  const query = byId('query');
  const results = byId('search-results');
  const normal = text => text.normalize('NFKC').toLowerCase().trim();
  const groupLabels = new Map([
    ['guide', '快速开始'],
    ['kit', '接入准备'],
    ['walkthrough', '三步接入'],
    ['cc-switch', 'CC Switch'],
    ['ai-guide', 'AI 读取对接'],
    ['software-guides', '常用软件设置'],
    ['api', '接口速查'],
    ['media', '图片与视频'],
    ['faq', '常见问题']
  ]);

  const topics = [...document.querySelectorAll('[data-entry]')].map(el => {
    const own = el.cloneNode(true);
    own.querySelectorAll('[data-entry]').forEach(child => child.remove());
    const parent = el.closest('[data-nav]');
    const group = parent && parent !== el ? (groupLabels.get(parent.id) || '') : '';
    return {
      id: el.id,
      name: el.dataset.entry,
      group,
      title: normal(el.dataset.entry),
      keys: normal(el.dataset.keywords || ''),
      text: normal(own.textContent)
    };
  });

  function resultIcon(name) {
    const icon = document.createElement('i');
    icon.className = 'ic i-' + name;
    icon.setAttribute('aria-hidden', 'true');
    return icon;
  }

  function highlightTitle(text, terms) {
    const frag = document.createDocumentFragment();
    const lower = text.toLowerCase();
    const hit = terms.find(t => t.length > 0 && lower.includes(t));
    if (!hit) {
      frag.append(document.createTextNode(text));
      return frag;
    }
    const idx = lower.indexOf(hit);
    if (idx > 0) frag.append(document.createTextNode(text.slice(0, idx)));
    const mark = document.createElement('mark');
    mark.textContent = text.slice(idx, idx + hit.length);
    frag.append(mark);
    if (idx + hit.length < text.length) frag.append(document.createTextNode(text.slice(idx + hit.length)));
    return frag;
  }

  let activeIdx = 0;
  function setActiveSearch(index) {
    const links = [...results.querySelectorAll('a')];
    if (!links.length) { activeIdx = -1; return; }
    activeIdx = ((index % links.length) + links.length) % links.length;
    links.forEach((link, i) => link.classList.toggle('is-active', i === activeIdx));
    links[activeIdx].scrollIntoView({ block: 'nearest' });
  }

  function renderResults() {
    const terms = normal(query.value).split(/\s+/).filter(Boolean);
    let found;
    if (terms.length) {
      found = topics.map(topic => {
        const scores = terms.map(t => topic.title.includes(t) ? 6 : topic.keys.includes(t) ? 3 : topic.text.includes(t) ? 1 : 0);
        return { topic, score: scores.includes(0) ? 0 : scores.reduce((a, b) => a + b, 0) };
      }).filter(r => r.score > 0).sort((a, b) => b.score - a.score).map(r => r.topic);
    } else {
      found = topics.filter(t => ['key', 'client-codex-desktop', 'client-claude-desktop', 'cc-switch', 'ai-guide', 'app-deepseek-harness', 'cherry', 'faq'].includes(t.id));
    }
    const items = found.map((topic, i) => {
      const li = document.createElement('li');
      const link = document.createElement('a');
      link.href = '#' + topic.id;
      const wrap = document.createElement('span');
      wrap.className = 'search-hit-text';
      const title = document.createElement('span');
      title.className = 'search-hit-title';
      title.append(highlightTitle(topic.name, terms));
      wrap.append(title);
      if (topic.group) {
        const grp = document.createElement('span');
        grp.className = 'search-hit-group';
        grp.textContent = topic.group;
        wrap.append(grp);
      }
      link.append(resultIcon('book-open'), wrap, resultIcon('arrow-right'));
      link.addEventListener('mouseenter', () => setActiveSearch(i));
      li.append(link);
      return li;
    });
    results.replaceChildren(...items);
    if (items.length) setActiveSearch(0);
    else activeIdx = -1;
    byId('search-status').textContent = !terms.length
      ? '常查主题'
      : found.length
        ? '找到 ' + found.length + ' 个相关主题'
        : '没有匹配的主题。试试软件名或报错数字。';
  }

  function openSearch() {
    if (menu.open) menu.close();
    if (lightbox && lightbox.open) lightbox.close();
    if (!search.open) search.showModal();
    renderResults();
    query.focus();
  }
  openSearchBtn.addEventListener('click', openSearch);
  search.addEventListener('close', () => { query.value = ''; });
  search.addEventListener('keydown', event => {
    if (event.isComposing || event.keyCode === 229) return;
    if (event.key === 'Escape') { event.preventDefault(); search.close(); return; }
    const links = [...results.querySelectorAll('a')];
    if (!links.length) return;
    if (event.key === 'ArrowDown') { event.preventDefault(); setActiveSearch(activeIdx + 1); }
    else if (event.key === 'ArrowUp') { event.preventDefault(); setActiveSearch(activeIdx - 1); }
    else if (event.key === 'Enter' && document.activeElement === query) {
      event.preventDefault();
      const hit = links[activeIdx >= 0 ? activeIdx : 0];
      if (hit) hit.click();
    }
  });
  query.addEventListener('input', renderResults);

  document.addEventListener('keydown', event => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
      event.preventDefault();
      openSearch();
    } else if (
      event.key === '/' &&
      !event.ctrlKey && !event.metaKey && !event.altKey && !search.open &&
      !/^(INPUT|TEXTAREA|SELECT)$/.test((event.target && event.target.tagName) || '') &&
      !(event.target && event.target.isContentEditable)
    ) {
      event.preventDefault();
      openSearch();
    }
  });

  // 11. Clipboard Copy with Instant Checkmark Micro-feedback
  let noticeTimer;
  const copyTimers = new WeakMap();
  function notify(msg) {
    clearTimeout(noticeTimer);
    byId('notice').textContent = msg;
    noticeTimer = setTimeout(() => { byId('notice').textContent = ''; }, 2800);
  }
  async function copyText(source) {
    const text = source.textContent.trim();
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      const sel = window.getSelection();
      const range = document.createRange();
      range.selectNodeContents(source);
      sel.removeAllRanges();
      sel.addRange(range);
      try {
        if (document.execCommand('copy')) { sel.removeAllRanges(); return true; }
      } catch { /* fallback remains selected */ }
      return false;
    }
  }
  document.addEventListener('click', async event => {
    const btn = event.target.closest('button[data-copy]');
    if (!btn) return;
    const source = byId(btn.dataset.copy);
    if (!source) return;
    const ok = await copyText(source);
    if (ok) {
      clearTimeout(copyTimers.get(btn));
      btn.classList.add('is-copied');
      const label = btn.querySelector('.copy-text');
      const prev = label ? (label.dataset.orig || (label.dataset.orig = label.textContent)) : '';
      if (label) label.textContent = '已复制';
      copyTimers.set(btn, setTimeout(() => {
        btn.classList.remove('is-copied');
        if (label) label.textContent = prev;
      }, 1800));
    }
    notify(ok ? '已复制到剪贴板' : '已选中文本，请手动复制。');
  });

  root.classList.add('enhanced');
  if (location.hash) restoreHash(); else updateNav();
})();
