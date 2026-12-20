'use strict';

// ─────────────────────────────────────────────────────────────────
//  CONFIG & CONSTANTS
// ─────────────────────────────────────────────────────────────────
const CONFIG = Object.assign(
  { BACKEND_URL: 'https://curio-backend-yxm1.onrender.com', PAGE_SIZE: 20 },
  window.CURIO_CONFIG || {},
);

const TOPICS = [
  { id: 'life-sciences-pharma', label: 'Life Sciences & Pharma', short: 'Life Sciences', icon: '🧬' },
  { id: 'medicine',             label: 'Medicine & Health',      short: 'Medicine',      icon: '🩺' },
  { id: 'ai-tech',              label: 'AI & Technology',        short: 'AI & Tech',     icon: '🤖' },
  { id: 'physical-sciences',    label: 'Physical Sciences',      short: 'Physical Sciences', icon: '⚗️' },
  { id: 'space',                label: 'Space & Cosmos',         short: 'Space',         icon: '🔭' },
  { id: 'earth',                label: 'Earth & Environment',    short: 'Earth',         icon: '🌍' },
  { id: 'society-economics',    label: 'Society & Economics',    short: 'Society',       icon: '🌐' },
  { id: 'history',              label: 'History & Civilisation', short: 'History',       icon: '🏛' },
  { id: 'arts-culture',         label: 'Arts & Culture',         short: 'Arts & Culture', icon: '🎨' },
];
const TOPIC = Object.fromEntries(TOPICS.map(t => [t.id, t]));

const LS = {
  theme: 'curio_theme', saved: 'curio_saved_cards', savedIds: 'curio_saved_ids',
  read: 'curio_read', interests: 'curio_interests', hideRead: 'curio_hide_read',
  hideInstall: 'curio_hide_install',
};
const MAX_READ = 3000;

// ─────────────────────────────────────────────────────────────────
//  STATE
// ─────────────────────────────────────────────────────────────────
function loadJSON(key, fallback) {
  try { const v = JSON.parse(localStorage.getItem(key)); return v ?? fallback; } catch { return fallback; }
}
function saveJSON(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* storage full or blocked */ }
}

const state = {
  theme:     localStorage.getItem(LS.theme) || (matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark'),
  tab:       'discover',
  view:      sessionStorage.getItem('curio_view') || 'foryou', // 'foryou' | 'all' | <topic id>
  lang:      sessionStorage.getItem('curio_lang') || 'all',
  interests: loadJSON(LS.interests, null), // null = never chosen
  hideRead:  localStorage.getItem(LS.hideRead) === '1',
  saved:     migrateSaved(),
  read:      new Set(loadJSON(LS.read, [])),
  // feed paging
  items:     [],
  urls:      new Set(),
  nextOffset: 0,
  seed:      newSeed(),
  loading:   false,
  requestId: 0,
};

function newSeed() { return 1 + Math.floor(Math.random() * 2147483000); }

/** Older versions stored ids and cards separately; keep only the cards, newest first. */
function migrateSaved() {
  const cards = loadJSON(LS.saved, []);
  if (!Array.isArray(cards)) return [];
  const seen = new Set();
  return cards
    .filter(c => c && c.url && !seen.has(c.url) && seen.add(c.url))
    .map(c => ({ ...c, savedAt: c.savedAt || 0 }))
    .sort((a, b) => b.savedAt - a.savedAt);
}
function persistSaved() {
  saveJSON(LS.saved, state.saved);
  saveJSON(LS.savedIds, state.saved.map(c => c.id)); // kept for older builds
  updateSavedBadge();
}
function isSaved(url) { return state.saved.some(c => c.url === url); }

// ─────────────────────────────────────────────────────────────────
//  SAFE HTML HELPERS
// ─────────────────────────────────────────────────────────────────
const $ = id => document.getElementById(id);

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
/** Only http(s) links ever reach an href or src. */
function safeUrl(u) {
  try {
    const url = new URL(String(u || ''), location.href);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : '';
  } catch { return ''; }
}

function timeAgo(iso) {
  const t = Date.parse(iso);
  if (isNaN(t)) return '';
  const s = (Date.now() - t) / 1000;
  if (s < 0) return 'today';
  if (s < 3600)   return Math.max(1, Math.round(s / 60)) + 'm ago';
  if (s < 86400)  return Math.round(s / 3600) + 'h ago';
  if (s < 604800) return Math.round(s / 86400) + 'd ago';
  if (s < 2629800) return Math.round(s / 604800) + 'w ago';
  return new Date(t).toLocaleDateString(undefined, { month: 'short', year: 'numeric' });
}
function hostOf(u) {
  try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; }
}

function cardLang(card) {
  return card.lang || 'en';
}

// ─────────────────────────────────────────────────────────────────
//  API
// ─────────────────────────────────────────────────────────────────
async function apiFetch(path, timeout = 25000) {
  const r = await fetch(CONFIG.BACKEND_URL + path, { signal: AbortSignal.timeout(timeout) });
  if (!r.ok) throw new Error('Backend ' + r.status);
  return r.json();
}

function feedQuery(offset) {
  const p = new URLSearchParams({ lang: state.lang, offset, limit: CONFIG.PAGE_SIZE, seed: state.seed });
  if (state.view === 'foryou') {
    p.set('category', 'all');
    if (state.interests && state.interests.length && state.interests.length < TOPICS.length) {
      p.set('topics', state.interests.join(','));
    }
  } else {
    p.set('category', state.view);
  }
  return '/api/feed?' + p.toString();
}

// ─────────────────────────────────────────────────────────────────
//  CARD RENDERING
// ─────────────────────────────────────────────────────────────────
const ICON = {
  bookmark: '<path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/>',
  share:    '<circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><line x1="8.59" y1="13.51" x2="15.42" y2="17.49"/><line x1="15.41" y1="6.51" x2="8.59" y2="10.49"/>',
  clock:    '<circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/>',
  check:    '<polyline points="20 6 9 17 4 12"/>',
  shield:   '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>',
};
const svg = (name, cls = '') => `<svg class="${cls}" viewBox="0 0 24 24" aria-hidden="true">${ICON[name]}</svg>`;

function imageHtml(card) {
  const t = TOPIC[card.topic];
  const img = safeUrl(card.image);
  const fallback = `<div class="img-fallback tint-${esc(card.topic || 'general')}" ${img ? 'hidden' : ''}><span>${t ? t.icon : '📖'}</span></div>`;
  return `
    <div class="card-img-wrap">
      ${img ? `<img src="${esc(img)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer" class="loading">` : ''}
      ${fallback}
      <span class="topic-tag tag-${esc(card.topic || 'general')} topic-badge-img">${esc(t ? t.short : 'General')}</span>
      ${card.type === 'research' ? '<span class="topic-tag tag-research research-badge">Research</span>' : ''}
    </div>`;
}

function buildCard(card) {
  const el = document.createElement('article');
  const lang = cardLang(card);
  const url = safeUrl(card.url);
  const read = state.read.has(card.url);
  el.className = 'card' + (lang === 'ar' ? ' card-rtl' : '') + (read ? ' is-read' : '');
  el.dataset.url = card.url;
  el.lang = lang;
  const when = timeAgo(card.pubDate);
  const reliability = card.reliability ? `<span class="reliability" title="Source reliability score${card.stance ? ' · ' + esc(card.stance) : ''}">${svg('shield')}${Number(card.reliability) | 0}</span>` : '';
  const saved = isSaved(card.url);
  el.innerHTML = `
    ${url ? `<a class="card-link" href="${esc(url)}" target="_blank" rel="noopener noreferrer" data-action="open">` : '<div class="card-link">'}
      ${imageHtml(card)}
      <div class="card-body" ${lang === 'ar' ? 'dir="rtl"' : ''}>
        <div class="card-meta">
          <span class="source-label">${esc(card.sourceLabel || card.source || hostOf(url))}</span>
          ${reliability}
          ${when ? `<span class="dot" aria-hidden="true">·</span><time datetime="${esc(card.pubDate)}">${esc(when)}</time>` : ''}
          <span class="read-flag" ${read ? '' : 'hidden'}>${svg('check')}Read</span>
        </div>
        <h2 class="card-title">${esc(card.title)}</h2>
        ${card.excerpt ? `<p class="card-excerpt">${esc(card.excerpt)}</p>` : ''}
      </div>
    ${url ? '</a>' : '</div>'}
    <div class="card-actions">
      <span class="read-time">${svg('clock')}${esc(card.readTime || '3 min')}</span>
      <div class="action-group">
        <button class="act-btn share-btn" data-action="share" aria-label="Share">${svg('share')}<span>Share</span></button>
        <button class="act-btn save-btn ${saved ? 'saved' : ''}" data-action="save" aria-pressed="${saved}" aria-label="${saved ? 'Remove from saved' : 'Save'}">${svg('bookmark')}</button>
      </div>
    </div>`;
  const img = el.querySelector('img');
  if (img) {
    img.addEventListener('load', () => img.classList.remove('loading'), { once: true });
    img.addEventListener('error', () => { img.remove(); el.querySelector('.img-fallback').hidden = false; }, { once: true });
  }
  return el;
}

function skeletons(n = 3) {
  return Array.from({ length: n }, () =>
    '<div class="card skeleton" aria-hidden="true"><div class="sk-img"></div><div class="card-body"><div class="sk-line w40"></div><div class="sk-line w90 tall"></div><div class="sk-line w70 tall"></div><div class="sk-line w100"></div></div></div>',
  ).join('');
}

// ─────────────────────────────────────────────────────────────────
//  DISCOVER FEED (paged, infinite scroll)
// ─────────────────────────────────────────────────────────────────
function visible(card) {
  if (state.hideRead && state.read.has(card.url)) return false;
  return true;
}

function setStatus(html) { $('discover-status').innerHTML = html; }

function feedTitle() {
  if (state.view === 'foryou') return 'For you';
  if (state.view === 'all') return 'Everything';
  return TOPIC[state.view]?.label || 'Discover';
}

/** Start a fresh feed (filter change, refresh). */
async function resetFeed({ newOrder = false } = {}) {
  if (newOrder) state.seed = newSeed();
  state.items = [];
  state.urls = new Set();
  state.nextOffset = 0;
  state.requestId++;
  state.loading = false;
  $('feed-title').textContent = feedTitle();
  $('discover-cards').innerHTML = skeletons(3);
  $('feed-end').hidden = true;
  setStatus('');
  $('feed').scrollTop = 0;
  await loadMore();
}

async function loadMore() {
  if (state.loading || state.nextOffset === null) return;
  state.loading = true;
  const reqId = state.requestId;
  const container = $('discover-cards');
  const first = state.nextOffset === 0;
  if (!first) container.insertAdjacentHTML('beforeend', '<div class="more-loading" aria-hidden="true"><div class="spinner"></div></div>');

  let data = null;
  let attempt = 0;
  const delays = [4000, 8000, 15000, 25000];
  while (!data && reqId === state.requestId) {
    try {
      data = await apiFetch(feedQuery(state.nextOffset));
    } catch (e) {
      if (!navigator.onLine) { setStatus('<p class="empty-state">You\'re offline. Pull down to try again when you\'re back online.</p>'); break; }
      if (attempt >= delays.length) {
        setStatus('<p class="empty-state">Couldn\'t reach the server. <button class="link-btn" data-action="retry">Try again</button></p>');
        break;
      }
      if (first) setStatus('<p class="waking">Waking the server up — this can take up to a minute on the first visit…</p>');
      await new Promise(r => setTimeout(r, delays[attempt++]));
    }
  }
  if (reqId !== state.requestId) return; // filters changed meanwhile
  container.querySelector('.more-loading')?.remove();
  if (first) container.innerHTML = '';
  state.loading = false;
  if (!data) return;
  setStatus('');

  const fresh = (data.items || []).filter(c => c && c.url && !state.urls.has(c.url));
  fresh.forEach(c => state.urls.add(c.url));
  state.items.push(...fresh);
  state.nextOffset = data.nextOffset;

  const frag = document.createDocumentFragment();
  fresh.filter(visible).forEach(c => frag.appendChild(buildCard(c)));
  container.appendChild(frag);
  persistSession();

  if (state.nextOffset === null) {
    if (!state.items.some(visible)) {
      container.innerHTML = `<p class="empty-state">Nothing here yet${state.lang !== 'all' ? ' in this language' : ''}. Try another topic or language.</p>`;
    } else {
      $('feed-end').hidden = false;
    }
  } else if (container.children.length < 6 || isNearBottom()) {
    // Not enough to scroll yet (e.g. everything was already read) — keep going.
    loadMore();
  }
}

function isNearBottom() {
  const f = $('feed');
  return f.scrollHeight - f.scrollTop - f.clientHeight < 800;
}

function setupInfiniteScroll() {
  const io = new IntersectionObserver(entries => {
    if (entries.some(e => e.isIntersecting) && state.tab === 'discover') loadMore();
  }, { root: $('feed'), rootMargin: '0px 0px 1200px 0px' });
  io.observe($('scroll-sentinel'));
}

/** Keep the current feed for this browser session so a reload doesn't refetch. */
function persistSession() {
  try {
    sessionStorage.setItem('curio_feed', JSON.stringify({
      key: sessionKey(), items: state.items, nextOffset: state.nextOffset, seed: state.seed, at: Date.now(),
    }));
  } catch { /* quota */ }
}
function sessionKey() { return [state.view, state.lang, (state.interests || []).join(',')].join('|'); }
function restoreSession() {
  try {
    const s = JSON.parse(sessionStorage.getItem('curio_feed'));
    if (!s || s.key !== sessionKey() || Date.now() - s.at > 60 * 60 * 1000 || !s.items.length) return false;
    state.items = s.items;
    state.urls = new Set(s.items.map(c => c.url));
    state.nextOffset = s.nextOffset;
    state.seed = s.seed;
    $('feed-title').textContent = feedTitle();
    const frag = document.createDocumentFragment();
    s.items.filter(visible).forEach(c => frag.appendChild(buildCard(c)));
    $('discover-cards').innerHTML = '';
    $('discover-cards').appendChild(frag);
    $('feed-end').hidden = state.nextOffset !== null;
    return true;
  } catch { return false; }
}

// ─────────────────────────────────────────────────────────────────
//  CARD ACTIONS (one delegated listener)
// ─────────────────────────────────────────────────────────────────
function findCard(url) {
  return state.items.find(c => c.url === url) || state.saved.find(c => c.url === url);
}

function markRead(url) {
  if (state.read.has(url)) return;
  state.read.add(url);
  const arr = [...state.read];
  if (arr.length > MAX_READ) arr.splice(0, arr.length - MAX_READ);
  state.read = new Set(arr);
  saveJSON(LS.read, arr);
  document.querySelectorAll('.card').forEach(el => {
    if (el.dataset.url !== url) return;
    el.classList.add('is-read');
    el.querySelector('.read-flag').hidden = false;
  });
}

function toggleSave(url) {
  const card = findCard(url);
  if (!card) return;
  const was = isSaved(url);
  if (was) state.saved = state.saved.filter(c => c.url !== url);
  else state.saved.unshift({ ...card, savedAt: Date.now() });
  persistSaved();
  document.querySelectorAll('.card').forEach(el => {
    if (el.dataset.url !== url) return;
    const b = el.querySelector('.save-btn');
    b.classList.toggle('saved', !was);
    b.setAttribute('aria-pressed', String(!was));
    b.setAttribute('aria-label', !was ? 'Remove from saved' : 'Save');
  });
  toast(was ? 'Removed from saved' : 'Saved');
}

async function share(url) {
  const card = findCard(url);
  const link = safeUrl(url);
  if (!link) return;
  if (navigator.share) {
    try { await navigator.share({ title: card?.title || 'Curio', text: card?.title || '', url: link }); return; }
    catch (e) { if (e.name === 'AbortError') return; }
  }
  try { await navigator.clipboard.writeText(link); toast('Link copied'); }
  catch { window.open(link, '_blank', 'noopener'); }
}

let toastTimer;
function toast(msg) {
  const t = $('toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 1800);
}

function setupCardActions() {
  document.addEventListener('click', e => {
    const target = e.target.closest('[data-action]');
    if (!target) return;
    const action = target.dataset.action;
    const holder = target.closest('[data-url]');
    const url = holder?.dataset.url;
    if (action === 'open' && url) markRead(url);
    else if (action === 'save' && url) { e.preventDefault(); toggleSave(url); }
    else if (action === 'share' && url) { e.preventDefault(); share(url); }
    else if (action === 'unsave' && url) { e.preventDefault(); toggleSave(url); renderSaved(); }
    else if (action === 'retry') { e.preventDefault(); resetFeed(); }
  });
  // Middle-click / cmd-click also count as opening.
  document.addEventListener('auxclick', e => {
    const a = e.target.closest('[data-action="open"]');
    const url = a?.closest('[data-url]')?.dataset.url;
    if (url) markRead(url);
  });
}

// ─────────────────────────────────────────────────────────────────
//  SAVED
// ─────────────────────────────────────────────────────────────────
function renderSaved() {
  const list = $('saved-list');
  const q = $('saved-search').value.trim().toLowerCase();
  const items = state.saved.filter(c => !q ||
    [c.title, c.sourceLabel, c.source, c.excerpt, TOPIC[c.topic]?.label].join(' ').toLowerCase().includes(q));

  $('saved-empty').hidden = state.saved.length > 0;
  $('export-btn').hidden = !state.saved.length;
  list.innerHTML = '';
  if (state.saved.length && !items.length) {
    list.innerHTML = '<li class="empty-state">No saved articles match your search.</li>';
    return;
  }
  const frag = document.createDocumentFragment();
  for (const c of items) {
    const li = document.createElement('li');
    li.className = 'saved-item';
    li.dataset.url = c.url;
    const img = safeUrl(c.image);
    const t = TOPIC[c.topic];
    const savedOn = c.savedAt ? new Date(c.savedAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) : '';
    li.innerHTML = `
      <a class="saved-link" href="${esc(safeUrl(c.url))}" target="_blank" rel="noopener noreferrer" data-action="open">
        <span class="saved-thumb tint-${esc(c.topic || 'general')}">${img ? `<img src="${esc(img)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : `<span>${t ? t.icon : '📖'}</span>`}</span>
        <span class="saved-body">
          <span class="saved-title" ${cardLang(c) === 'ar' ? 'dir="rtl"' : ''}>${esc(c.title)}</span>
          <span class="saved-meta">${esc(c.sourceLabel || hostOf(c.url))} · ${esc(t ? t.short : 'General')}${savedOn ? ' · saved ' + esc(savedOn) : ''}</span>
          <span class="saved-domain">${esc(hostOf(c.url))}</span>
        </span>
      </a>
      <button class="act-btn share-btn" data-action="share" aria-label="Share ${esc(c.title)}">${svg('share')}</button>
      <button class="saved-del" data-action="unsave" aria-label="Remove ${esc(c.title)} from saved">✕</button>`;
    li.querySelector('img')?.addEventListener('error', ev => { ev.target.replaceWith(Object.assign(document.createElement('span'), { textContent: t ? t.icon : '📖' })); }, { once: true });
    frag.appendChild(li);
  }
  list.appendChild(frag);
}

function exportSaved() {
  const lines = ['# Curio — saved articles', '', `Exported ${new Date().toLocaleString()}`, ''];
  for (const c of state.saved) {
    lines.push(`- [${c.title.replace(/[[\]]/g, '')}](${c.url}) — ${c.sourceLabel || hostOf(c.url)}${c.pubDate ? ', ' + new Date(c.pubDate).toLocaleDateString() : ''}`);
  }
  const blob = new Blob([lines.join('\n') + '\n'], { type: 'text/markdown' });
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: 'curio-saved.md' });
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}

function updateSavedBadge() {
  const b = $('saved-count');
  b.textContent = state.saved.length > 99 ? '99+' : String(state.saved.length);
  b.hidden = !state.saved.length;
}

// ─────────────────────────────────────────────────────────────────
//  NAVIGATION, FILTERS, MENUS
// ─────────────────────────────────────────────────────────────────
let discoverScroll = 0;

function setTab(tab) {
  const feed = $('feed');
  if (state.tab === 'discover') discoverScroll = feed.scrollTop;
  state.tab = tab;
  document.querySelectorAll('.nav-item').forEach(el => {
    const on = el.dataset.tab === tab;
    el.classList.toggle('active', on);
    if (on) el.setAttribute('aria-current', 'page'); else el.removeAttribute('aria-current');
  });
  $('feed-discover').hidden = tab !== 'discover';
  $('feed-saved').hidden = tab !== 'saved';
  $('filter-wrap').hidden = tab !== 'discover';
  if (tab === 'saved') { feed.scrollTop = 0; renderSaved(); }
  else requestAnimationFrame(() => { feed.scrollTop = discoverScroll; });
}

function renderTopicMenu() {
  const opts = [
    { id: 'foryou', label: '✨ For you' },
    { id: 'all', label: 'Everything' },
    ...TOPICS.map(t => ({ id: t.id, label: `${t.icon} ${t.label}` })),
  ];
  $('filter-dropdown').innerHTML = opts.map(o =>
    `<button class="filter-opt ${state.view === o.id ? 'active' : ''}" role="menuitemradio" aria-checked="${state.view === o.id}" data-view="${o.id}">${esc(o.label)}</button>`,
  ).join('') + '<button class="filter-opt menu-extra" role="menuitem" data-open="interests">⚙︎ Edit interests</button>';
  $('filter-btn').classList.toggle('active', state.view !== 'foryou');
}

function setView(view) {
  if (state.view === view) return;
  state.view = view;
  sessionStorage.setItem('curio_view', view);
  renderTopicMenu();
  resetFeed();
}

function setLang(lang) {
  if (state.lang === lang) return;
  state.lang = lang;
  sessionStorage.setItem('curio_lang', lang);
  syncLangMenu();
  resetFeed();
}

function syncLangMenu() {
  const lang = state.lang;
  document.querySelectorAll('[data-lang]').forEach(o => {
    o.classList.toggle('active', o.dataset.lang === lang);
    o.setAttribute('aria-checked', String(o.dataset.lang === lang));
  });
  $('lang-btn').classList.toggle('active', lang !== 'all');
}

function closeMenus(except) {
  for (const [btn, menu] of [['lang-btn', 'lang-dropdown'], ['filter-btn', 'filter-dropdown']]) {
    if (menu === except) continue;
    $(menu).classList.remove('open');
    $(btn).setAttribute('aria-expanded', 'false');
  }
}
function toggleMenu(btnId, menuId) {
  const open = !$(menuId).classList.contains('open');
  closeMenus(menuId);
  $(menuId).classList.toggle('open', open);
  $(btnId).setAttribute('aria-expanded', String(open));
  if (open) $(menuId).querySelector('.active, .filter-opt')?.focus();
}

function setupMenus() {
  $('lang-btn').addEventListener('click', e => { e.stopPropagation(); toggleMenu('lang-btn', 'lang-dropdown'); });
  $('filter-btn').addEventListener('click', e => { e.stopPropagation(); toggleMenu('filter-btn', 'filter-dropdown'); });
  $('lang-dropdown').addEventListener('click', e => {
    const o = e.target.closest('[data-lang]');
    if (o) { closeMenus(); setLang(o.dataset.lang); }
  });
  $('filter-dropdown').addEventListener('click', e => {
    const o = e.target.closest('[data-view], [data-open]');
    if (!o) return;
    closeMenus();
    if (o.dataset.open === 'interests') openInterests();
    else setView(o.dataset.view);
  });
  document.addEventListener('click', () => closeMenus());
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') closeMenus();
    // Arrow keys inside an open menu
    const menu = e.target.closest?.('.filter-dropdown.open');
    if (menu && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
      e.preventDefault();
      const items = [...menu.querySelectorAll('.filter-opt')];
      const i = items.indexOf(document.activeElement);
      items[(i + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length].focus();
    }
  });
}

// ─────────────────────────────────────────────────────────────────
//  INTERESTS SHEET
// ─────────────────────────────────────────────────────────────────
function openInterests() {
  const chosen = new Set(state.interests || TOPICS.map(t => t.id));
  $('interest-chips').innerHTML = TOPICS.map(t => `
    <label class="chip">
      <input type="checkbox" value="${t.id}" ${chosen.has(t.id) ? 'checked' : ''}>
      <span>${t.icon} ${esc(t.label)}</span>
    </label>`).join('');
  $('hide-read').checked = state.hideRead;
  updateInterestsButton();
  $('interests').showModal();
}
function chosenInterests() {
  return [...$('interest-chips').querySelectorAll('input:checked')].map(i => i.value);
}
function updateInterestsButton() {
  const n = chosenInterests().length;
  $('interests-save').disabled = n === 0;
  $('interests-save').textContent = n === 0 ? 'Pick at least one' : 'Show my feed';
}
function setupInterests() {
  $('interest-chips').addEventListener('change', updateInterestsButton);
  $('interests-all').addEventListener('click', () => {
    $('interest-chips').querySelectorAll('input').forEach(i => { i.checked = true; });
    updateInterestsButton();
  });
  $('interests-form').addEventListener('submit', () => {
    const picks = chosenInterests();
    if (!picks.length) return;
    const changed = JSON.stringify(picks) !== JSON.stringify(state.interests) || $('hide-read').checked !== state.hideRead;
    state.interests = picks;
    state.hideRead = $('hide-read').checked;
    saveJSON(LS.interests, picks);
    localStorage.setItem(LS.hideRead, state.hideRead ? '1' : '0');
    if (changed) { state.view = 'foryou'; renderTopicMenu(); resetFeed(); }
  });
  // First launch: if the sheet is dismissed without choosing, use every topic.
  $('interests').addEventListener('close', () => {
    if (!state.interests) { state.interests = TOPICS.map(t => t.id); saveJSON(LS.interests, state.interests); }
  });
}

// ─────────────────────────────────────────────────────────────────
//  PULL TO REFRESH
// ─────────────────────────────────────────────────────────────────
function setupPullToRefresh() {
  const feed = $('feed');
  const ptr = $('ptr-indicator');
  const arrow = ptr.querySelector('.ptr-arrow');
  const THRESHOLD = 72;
  let startY = 0, pulling = false, ready = false;

  const reset = () => { ptr.style.height = '0'; ptr.style.opacity = '0'; ptr.classList.remove('ready', 'loading'); arrow.style.transform = ''; };

  feed.addEventListener('touchstart', e => {
    if (feed.scrollTop <= 0 && state.tab === 'discover' && !state.loading) {
      startY = e.touches[0].clientY; pulling = true; ready = false;
    }
  }, { passive: true });

  feed.addEventListener('touchmove', e => {
    if (!pulling) return;
    const dist = e.touches[0].clientY - startY;
    if (dist <= 0) { pulling = false; reset(); return; }
    const h = Math.min(dist * 0.45, THRESHOLD + 16);
    ptr.style.height = h + 'px';
    ptr.style.opacity = Math.min(h / THRESHOLD, 1);
    arrow.style.transform = `rotate(${Math.min((h / THRESHOLD) * 180, 180)}deg)`;
    ready = h >= THRESHOLD;
    ptr.classList.toggle('ready', ready);
  }, { passive: true });

  feed.addEventListener('touchend', async () => {
    if (!pulling) return;
    pulling = false;
    if (!ready) return reset();
    ptr.style.height = '48px';
    ptr.classList.add('loading');
    await resetFeed({ newOrder: true });
    reset();
  });
}

// ─────────────────────────────────────────────────────────────────
//  THEME
// ─────────────────────────────────────────────────────────────────
const SUN = '<circle cx="12" cy="12" r="5"/><line x1="12" y1="1" x2="12" y2="3"/><line x1="12" y1="21" x2="12" y2="23"/><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"/><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"/><line x1="1" y1="12" x2="3" y2="12"/><line x1="21" y1="12" x2="23" y2="12"/><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"/><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"/>';
const MOON = '<path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/>';

function setTheme(theme) {
  state.theme = theme;
  $('app').dataset.theme = theme;
  document.documentElement.style.colorScheme = theme;
  document.body.style.background = theme === 'dark' ? '#08090d' : '#e9e4da';
  localStorage.setItem(LS.theme, theme);
  $('theme-color-meta').content = theme === 'dark' ? '#0d0f14' : '#f4f0e8';
  $('theme-icon').innerHTML = theme === 'dark' ? SUN : MOON;
  $('theme-btn').setAttribute('aria-label', theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme');
}

// ─────────────────────────────────────────────────────────────────
//  PWA & CONNECTIVITY
// ─────────────────────────────────────────────────────────────────
function registerSW() {
  if (!('serviceWorker' in navigator)) return;
  navigator.serviceWorker.register('sw.js').then(reg => {
    reg.addEventListener('updatefound', () => {
      const w = reg.installing;
      w?.addEventListener('statechange', () => {
        if (w.state === 'installed' && navigator.serviceWorker.controller) toast('Curio was updated — reopen to see what\'s new');
      });
    });
  }).catch(() => {});
}

function showInstallBanner(promptEvent) {
  const slot = $('install-slot');
  slot.innerHTML = `
    <div class="install-banner" role="region" aria-label="Install Curio">
      <img src="icons/icon-192.png" alt="" width="32" height="32">
      <div class="install-text"><b>Install Curio</b><small>Add it to your home screen</small></div>
      <button class="install-action" id="install-yes">Install</button>
      <button class="install-close" id="install-no" aria-label="Dismiss">✕</button>
    </div>`;
  $('install-yes').onclick = async () => {
    promptEvent.prompt();
    await promptEvent.userChoice.catch(() => {});
    slot.innerHTML = '';
  };
  $('install-no').onclick = () => { slot.innerHTML = ''; localStorage.setItem(LS.hideInstall, '1'); };
}

function setupConnectivity() {
  const update = () => { $('offline-bar').hidden = navigator.onLine; };
  window.addEventListener('online', () => {
    update();
    if (!state.items.length) resetFeed();
  });
  window.addEventListener('offline', update);
  update();
}

// ─────────────────────────────────────────────────────────────────
//  INIT
// ─────────────────────────────────────────────────────────────────
function init() {
  setTheme(state.theme);
  if (state.view !== 'foryou' && state.view !== 'all' && !TOPIC[state.view]) state.view = 'foryou';
  if (!['all', 'en', 'fr', 'ar'].includes(state.lang)) state.lang = 'all';
  renderTopicMenu();
  syncLangMenu();
  updateSavedBadge();

  document.querySelectorAll('.nav-item').forEach(el => el.addEventListener('click', () => setTab(el.dataset.tab)));
  $('theme-btn').addEventListener('click', () => setTheme(state.theme === 'dark' ? 'light' : 'dark'));
  $('refresh-btn').addEventListener('click', () => resetFeed({ newOrder: true }));
  $('end-refresh').addEventListener('click', () => resetFeed({ newOrder: true }));
  $('saved-search').addEventListener('input', renderSaved);
  $('export-btn').addEventListener('click', exportSaved);

  setupMenus();
  setupInterests();
  setupCardActions();
  setupPullToRefresh();
  setupInfiniteScroll();
  setupConnectivity();
  registerSW();

  window.addEventListener('beforeinstallprompt', e => {
    e.preventDefault();
    if (!localStorage.getItem(LS.hideInstall)) showInstallBanner(e);
  });

  if (!state.interests) openInterests();
  if (!restoreSession()) resetFeed();
}

document.addEventListener('DOMContentLoaded', init);
