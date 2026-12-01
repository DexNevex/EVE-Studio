import { api } from './api.js';
import { h, toast, errorText, closePopMenu, popMenu } from './ui.js';
import { renderLabs } from './labs.js';
import { renderRunning } from './running.js';
import { renderSettings } from './settings.js';
import { renderLogin } from './login.js';
import { icon } from './icons.js';
import { Workbench } from './workbench.js';
import { IS4, ISEVE, PLATFORM, CLASSIC_URL } from './flavor.js';

// Name the app after the server it runs on (index.html says PNET Studio).
document.title = `${PLATFORM} Studio`;
{ const b = document.querySelector('.brand span'); if (b) b.textContent = `${PLATFORM} Studio`; }

export const app = {
  user: null,
  view: null, // object with destroy()
};

const viewEl = document.getElementById('view');
let resTimer = null;

function setResources(data) {
  for (const k of ['cpu', 'mem', 'disk']) {
    const v = Number(data && data[k]);
    const bar = document.getElementById('res-' + k);
    if (!bar) continue;
    const pct = Number.isFinite(v) && v >= 0 ? Math.min(100, v) : 0;
    bar.style.width = pct + '%';
    bar.className = pct > 85 ? 'hot' : pct > 65 ? 'warm' : '';
    bar.parentElement.parentElement.title = `${k.toUpperCase()} ${Number.isFinite(v) && v >= 0 ? v + '%' : 'n/a'}`;
  }
}

async function pollResources() {
  if (document.hidden || !app.user) return;
  try { setResources(await api.sysmon()); } catch { /* ignore */ }
}

// ---------- theme ----------
const THEME_KEY = 'studio-theme'; // 'light' | 'dark' | absent = follow the system
const systemDark = window.matchMedia('(prefers-color-scheme: dark)');

export function getThemeChoice() { return localStorage.getItem(THEME_KEY) || 'system'; }
export function setThemeChoice(v) {
  if (v === 'system') localStorage.removeItem(THEME_KEY); else localStorage.setItem(THEME_KEY, v);
  applyTheme();
}
function currentTheme() {
  return localStorage.getItem(THEME_KEY) || (systemDark.matches ? 'dark' : 'light');
}

function applyTheme() {
  const t = currentTheme();
  document.documentElement.dataset.theme = t;
  const btn = document.getElementById('theme-btn');
  if (btn) {
    btn.replaceChildren(icon(t === 'dark' ? 'sun' : 'moon', { size: 16 }));
    btn.title = t === 'dark' ? 'Switch to light mode' : 'Switch to dark mode';
    btn.setAttribute('aria-label', btn.title);
  }
}

function toggleTheme() {
  localStorage.setItem(THEME_KEY, currentTheme() === 'dark' ? 'light' : 'dark');
  applyTheme();
}

systemDark.addEventListener('change', () => { if (!localStorage.getItem(THEME_KEY)) applyTheme(); });
applyTheme();

function renderUser() {
  const el = document.getElementById('user');
  el.replaceChildren(h('button', { id: 'theme-btn', class: 'icon-btn chrome', onclick: toggleTheme }));
  applyTheme();
  if (!app.user) return;
  const name = app.user.username || 'user';
  el.append(
    h('a', { class: 'btn ghost sm', href: CLASSIC_URL, title: `Open the standard ${PLATFORM} interface` }, icon('classic', { size: 14 }), 'Classic UI'),
    h('button', { class: 'user-btn', title: 'Account', 'aria-label': `Account menu for ${name}`,
      onclick: (e) => popMenu(e.currentTarget, [
        { header: `Signed in as ${name}` },
        { label: 'Settings', icon: icon('gear', { size: 14 }), fn: () => { location.hash = '#/settings'; } },
        { label: 'Sign out', icon: icon('logout', { size: 14 }), fn: signOut },
      ]) }, h('span', { class: 'avatar' }, name.slice(0, 1).toUpperCase()), h('span', { class: 'user-name' }, name)));
}

async function signOut() {
  try { await api.logout(); } catch { /* the cookie is gone either way */ }
  app.user = null;
  clearInterval(resTimer);
  renderUser();
  location.hash = '#/login';
}

export function setCrumbs(parts) {
  const el = document.getElementById('crumbs');
  el.replaceChildren(...parts.map((p, i) => [
    i ? h('span', { class: 'sep' }, '/') : null,
    p.href ? h('a', { href: p.href }, p.label) : h('span', { class: 'current' }, p.label),
  ]).flat().filter(Boolean));
}

export function setTopActions(nodes) {
  document.getElementById('topbar-actions').replaceChildren(...(nodes || []));
}

// ---------- sidebar ----------
// Studio pages live here; the rest open PNET's standard pages for the same
// account (admin-only ones are hidden for other users, as in PNET).
const isAdmin = () => { const r = String((app.user && app.user.role) ?? ''); return r === '0' || r.toLowerCase() === 'admin'; };
const NAV4 = [
  { group: 'Workspace', items: [
    { id: 'labs', label: 'Labs', icon: 'layers', href: '#/' },
    { id: 'running', label: 'Running labs', icon: 'play', href: '#/running' },
  ] },
  { group: 'Platform', classic: true, items: [
    { label: 'System status', icon: 'gauge', url: '/store/public/admin/status/view' },
    { label: 'Lab sessions', icon: 'history', url: '/store/public/admin/lab_sessions/view', admin: true },
    { label: 'Users', icon: 'users', url: '/store/public/admin/users/view', admin: true },
    { label: 'User roles', icon: 'user', url: '/store/public/admin/user_roles/view', admin: true },
    { label: 'System settings', icon: 'gear', url: '/store/public/admin/system/view', admin: true },
    { label: 'Profile', icon: 'user', url: '/store/public/admin/profile/view' },
  ] },
  { group: 'Studio', items: [
    { id: 'settings', label: 'Settings', icon: 'gear', href: '#/settings' },
  ] },
];
// EVE-NG: its own UI is one page at "/", so classic links open it there.
const NAV_EVE = [
  { group: 'Workspace', items: [
    { id: 'labs', label: 'Labs', icon: 'layers', href: '#/' },
    { id: 'running', label: 'Open lab', icon: 'play', href: '#/running' },
  ] },
  { group: 'Platform', classic: true, items: [
    { label: 'EVE-NG interface', icon: 'classic', url: '/?classic=1' },
  ] },
  { group: 'Studio', items: [
    { id: 'settings', label: 'Settings', icon: 'gear', href: '#/settings' },
  ] },
];
const NAV8 = [
  { group: 'Workspace', items: [
    { id: 'labs', label: 'Labs', icon: 'layers', href: '#/' },
    { id: 'running', label: 'Running labs', icon: 'play', href: '#/running' },
  ] },
  { group: 'Resources', classic: true, items: [
    { label: 'History', icon: 'chart', route: 'history', admin: true },
    { label: 'Images', icon: 'disk', route: 'images', admin: true },
    { label: 'Docker devices', icon: 'container', route: 'devices', admin: true },
    { label: 'Network', icon: 'bridge', route: 'network', admin: true },
    { label: 'Clusters', icon: 'server', route: 'clusters', admin: true },
  ] },
  { group: 'Platform', classic: true, items: [
    { label: 'System', icon: 'gauge', route: 'system' },
    { label: 'Branding', icon: 'brush', route: 'custom', admin: true },
    { label: 'Users & roles', icon: 'users', route: 'users', admin: true },
    { label: 'Mail', icon: 'mail', route: 'mail', admin: true },
    { label: 'Logs', icon: 'history', route: 'logs', admin: true },
  ] },
  { group: 'Tools', classic: true, items: [
    { label: 'AI / MCP', icon: 'spark', route: 'ai', admin: true },
    { label: 'Import data', icon: 'swap', route: 'data', admin: true },
  ] },
  { group: 'Studio', items: [
    { id: 'settings', label: 'Settings', icon: 'gear', href: '#/settings' },
  ] },
];

function shell(active) {
  const collapsed = localStorage.getItem('studio-nav-collapsed') === '1';
  const nav = h('nav', { class: `sidenav ${collapsed ? 'collapsed' : ''}`, 'aria-label': 'Main' });
  for (const g of (ISEVE ? NAV_EVE : IS4 ? NAV4 : NAV8)) {
    const items = g.items.filter((it) => !it.admin || isAdmin());
    if (!items.length) continue;
    nav.append(h('div', { class: 'nav-group' }, g.group, g.classic ? h('span', { class: 'nav-tag', title: `Opens in the standard ${PLATFORM} interface` }, ISEVE ? 'EVE' : 'PNET') : null));
    for (const it of items) {
      const href = it.href || it.url || `/main/?classic=1#/${it.route}`;
      nav.append(h('a', { class: `nav-item ${it.id === active ? 'active' : ''}`, href, title: it.label,
        'aria-current': it.id === active ? 'page' : undefined },
        icon(it.icon, { size: 16 }), h('span', {}, it.label), it.href ? null : h('span', { class: 'ext' }, icon('chevronRight', { size: 12 }))));
    }
  }
  nav.append(h('button', { class: 'nav-collapse', title: collapsed ? 'Expand sidebar' : 'Collapse sidebar',
    onclick: () => { const c = !nav.classList.contains('collapsed'); nav.classList.toggle('collapsed', c); localStorage.setItem('studio-nav-collapsed', c ? '1' : '0'); } },
  icon('chevronLeft', { size: 14 })));
  const main = h('div', { class: 'shell-main' });
  viewEl.append(h('div', { class: 'shell' }, nav, main));
  return main;
}

// ---------- routing ----------
async function route() {
  closePopMenu();
  if (app.view && app.view.destroy) app.view.destroy();
  app.view = null;
  viewEl.replaceChildren();
  setTopActions([]);
  setCrumbs([]);
  const hash = location.hash || '#/';
  if (hash.startsWith('#/login')) {
    if (app.user) { location.replace('#/'); return; }
    const next = decodeURIComponent((hash.match(/[?&]next=([^&]*)/) || [])[1] || '');
    app.view = renderLogin(viewEl, { next, onSignedIn: signedIn });
    return;
  }
  if (!app.user) { location.replace('#/login' + (hash !== '#/' ? '?next=' + encodeURIComponent(hash) : '')); return; }
  try {
    if (hash.startsWith('#/lab')) {
      const wb = new Workbench(viewEl, app);
      app.view = wb;
      await wb.init();
    } else if (hash.startsWith('#/running')) {
      app.view = await renderRunning(shell('running'), app);
    } else if (hash.startsWith('#/settings')) {
      app.view = await renderSettings(shell('settings'), app);
    } else {
      const folder = decodeURIComponent((hash.match(/^#\/folder(\/.*)$/) || [])[1] || '/');
      app.view = await renderLabs(shell('labs'), app, folder);
    }
  } catch (e) {
    viewEl.replaceChildren(h('div', { class: 'empty-state' },
      h('h2', {}, 'Something went wrong'), h('p', {}, errorText(e)),
      h('a', { class: 'btn primary', href: '#/' }, 'Back to labs')));
  }
}

async function signedIn(next) {
  try { app.user = await api.auth(); } catch (e) { toast(errorText(e), 'error'); return; }
  startSession();
  location.hash = next && next.startsWith('#/') && !next.startsWith('#/login') ? next : '#/';
}

function startSession() {
  renderUser();
  pollResources();
  clearInterval(resTimer);
  resTimer = setInterval(pollResources, 5000);
}

window.addEventListener('studio:unauthorized', () => {
  if (!app.user) return;
  app.user = null;
  clearInterval(resTimer);
  renderUser();
  toast(`Your ${PLATFORM} session ended. Sign in again.`, 'info');
  const hash = location.hash || '#/';
  location.hash = '#/login' + (hash.startsWith('#/login') ? '' : '?next=' + encodeURIComponent(hash));
});

async function boot() {
  try {
    app.user = await api.auth();
    startSession();
  } catch (e) {
    renderUser();
    if (e.status !== 401 && e.status !== 412) toast(errorText(e), 'error');
  }
  window.addEventListener('hashchange', route);
  route();
}

boot();
