// Labs page: folder browser with search, sort, state filter, list/grid views,
// bulk actions, import/export and a details panel with a topology preview.
import { api } from './api.js';
import { PLATFORM } from './flavor.js';
import { h, toast, errorText, formDialog, confirmDialog, popMenu } from './ui.js';
import { setCrumbs, setTopActions } from './app.js';
import { icon } from './icons.js';
import { renderPreview, previewStats } from './preview.js';

const labName = (file) => String(file || '').replace(/\.unl$/, '');
const parentOf = (path) => { const i = path.lastIndexOf('/'); return i <= 0 ? '/' : path.slice(0, i); };
const joinPath = (folder, name) => (folder === '/' ? '' : folder) + '/' + name;
const folderHref = (path) => (path === '/' ? '#/' : '#/folder' + encodeURI(path));
const pref = (k, d) => { try { return localStorage.getItem(k) || d; } catch { return d; } };
const setPref = (k, v) => { try { localStorage.setItem(k, v); } catch { /* storage blocked */ } };

export async function renderLabs(root, app, folder) {
  let destroyed = false;
  const st = {
    listing: { folders: [], labs: [] },
    sessions: [],
    q: '',
    sort: pref('studio-labs-sort', 'name-asc'),
    state: 'all',
    view: pref('studio-labs-view', 'list'),
    sel: new Set(), // checked paths
    active: null, // lab shown in the details panel
    health: { status: 'loading' },
  };
  const previews = new Map(); // path -> data | 'fail' | Promise

  setCrumbs([{ label: 'Labs', href: '#/' }, ...crumbParts(folder).slice(1).map((c, i, a) => (i === a.length - 1 ? { label: c.label } : { label: c.label, href: folderHref(c.path) }))]);
  setTopActions([]);

  // ---------- skeleton ----------
  const healthEl = h('button', { class: 'health-pill loading', title: 'Server health checks', onclick: (e) => showHealth(e.currentTarget) });
  const fileInput = h('input', { type: 'file', accept: '.zip,.unl', multiple: true, hidden: true, onchange: (e) => importFiles([...e.target.files]) });
  const head = h('header', { class: 'page-card page-head' },
    h('div', { class: 'page-title' }, h('h1', {}, 'Labs'), healthEl),
    h('div', { class: 'page-actions' },
      h('button', { class: 'btn ghost', onclick: newFolder }, icon('folder', { size: 15 }), 'New folder'),
      h('button', { class: 'btn primary', onclick: newLab }, icon('plus', { size: 15 }), 'New lab'),
      h('button', { class: 'btn ghost', onclick: () => fileInput.click(), title: 'Import .zip or .unl lab files into this folder' }, icon('download', { size: 15 }), 'Import'),
      h('button', { class: 'btn ghost', onclick: () => exportItems([...st.sel]), title: 'Export the checked labs and folders as a .zip' }, icon('upload', { size: 15 }), 'Export'),
      h('button', { class: 'btn ghost', onclick: () => { load(); checkHealth(); } }, icon('refresh', { size: 15 }), 'Refresh'),
      fileInput));

  const searchEl = h('label', { class: 'search-box' }, icon('search', { size: 15 }),
    h('input', { type: 'search', placeholder: 'Search labs and folders', 'aria-label': 'Search labs and folders',
      oninput: (e) => { st.q = e.target.value.trim().toLowerCase(); draw(); } }));
  const sortEl = h('select', { class: 'select', 'aria-label': 'Sort', onchange: (e) => { st.sort = e.target.value; setPref('studio-labs-sort', st.sort); draw(); } },
    ...[['name-asc', 'Name A–Z'], ['name-desc', 'Name Z–A'], ['new', 'Newest first'], ['old', 'Oldest first']]
      .map(([v, l]) => h('option', { value: v, selected: v === st.sort || undefined }, l)));
  const stateEl = h('select', { class: 'select', 'aria-label': 'Filter by state', onchange: (e) => { st.state = e.target.value; draw(); } },
    h('option', { value: 'all' }, 'All states'), h('option', { value: 'running' }, 'Running'), h('option', { value: 'open' }, 'Open'), h('option', { value: 'closed' }, 'Not open'));
  const viewBtns = h('div', { class: 'seg view-toggle', role: 'group', 'aria-label': 'View' });
  const crumbsEl = h('nav', { class: 'folder-crumbs', 'aria-label': 'Folder path' });
  const bulkEl = h('div', { class: 'bulk-bar', hidden: true });
  const listEl = h('div', { class: 'lab-list' });
  const browser = h('section', { class: 'page-card browser' },
    crumbsEl,
    h('div', { class: 'browser-tools' }, searchEl, sortEl, stateEl, viewBtns),
    bulkEl, listEl);
  const detail = h('aside', { class: 'page-card detail', 'aria-label': 'Details' });
  root.append(h('div', { class: 'labs-page' }, head, h('div', { class: 'labs-body' }, browser, detail)));

  // Drag files onto the page to import them.
  root.addEventListener('dragover', (e) => { if (e.dataTransfer && [...e.dataTransfer.types].includes('Files')) { e.preventDefault(); browser.classList.add('drop'); } });
  root.addEventListener('dragleave', (e) => { if (e.target === browser) browser.classList.remove('drop'); });
  root.addEventListener('drop', (e) => { if (e.dataTransfer && e.dataTransfer.files.length) { e.preventDefault(); browser.classList.remove('drop'); importFiles([...e.dataTransfer.files]); } });

  // ---------- data ----------
  async function load() {
    try {
      const [l, s] = await Promise.all([api.folder(folder), api.sessions().catch(() => [])]);
      if (destroyed) return;
      st.listing = l || { folders: [], labs: [] };
      st.sessions = s || [];
      const paths = new Set((st.listing.labs || []).map((x) => x.path).concat((st.listing.folders || []).map((x) => x.path)));
      for (const p of [...st.sel]) if (!paths.has(p)) st.sel.delete(p);
      if (st.active && !paths.has(st.active)) st.active = null;
      draw();
    } catch (e) {
      listEl.replaceChildren(h('div', { class: 'empty-state small' }, h('p', {}, errorText(e))));
    }
  }

  async function checkHealth() {
    if (!api.healthAvailable) { healthEl.hidden = true; return; }
    st.health = { status: 'loading' };
    drawHealth();
    try {
      const d = await api.health();
      if (destroyed) return;
      const checks = (d && d.checks) || [];
      st.health = { status: (d && d.overall) || 'ok', checks, time: new Date() };
    } catch (e) {
      st.health = { status: 'unknown', error: errorText(e), time: new Date() };
    }
    drawHealth();
  }

  function drawHealth() {
    const hs = st.health;
    const warn = (hs.checks || []).filter((c) => c.status === 'warn').length;
    const fail = (hs.checks || []).filter((c) => c.status === 'fail').length;
    const text = { loading: 'Checking…', ok: 'System healthy', degraded: `${warn} warning${warn === 1 ? '' : 's'}`, fail: `${fail} problem${fail === 1 ? '' : 's'}`, unknown: 'Health unknown' }[hs.status] || hs.status;
    healthEl.className = `health-pill ${hs.status}`;
    healthEl.replaceChildren(h('span', { class: 'dot' }), h('b', {}, text),
      hs.time ? h('span', { class: 'muted' }, 'Checked ' + hs.time.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })) : null,
      icon('refresh', { size: 12 }));
  }

  function showHealth(anchor) {
    const hs = st.health;
    const items = [{ header: 'Server health' }];
    if (hs.error) items.push({ label: hs.error, fn: () => {}, disabled: true });
    for (const c of (hs.checks || []).slice().sort((a, b) => ['fail', 'warn', 'ok'].indexOf(a.status) - ['fail', 'warn', 'ok'].indexOf(b.status))) {
      items.push({ label: `${c.name}${c.detail ? ' · ' + c.detail : ''}`, icon: h('span', { class: `hc-dot ${c.status}` }), fn: () => {}, disabled: c.status === 'ok' });
    }
    items.push({ sep: true }, { label: 'Run checks again', icon: icon('refresh', { size: 14 }), fn: checkHealth });
    popMenu(anchor, items);
  }

  function sessionFor(path) { return st.sessions.find((x) => x.path === path && x.can_manage !== false); }
  function stateOf(path) {
    const s = sessionFor(path);
    if (!s) return { key: 'closed', running: 0, total: 0, sess: null };
    const running = Number(s.nodes_running || 0);
    return { key: running > 0 ? 'running' : 'open', running, total: Number(s.nodes_total || 0), sess: s };
  }

  function visibleItems() {
    const q = st.q;
    const folders = (st.listing.folders || []).filter((f) => f.name !== '..' && (!q || f.name.toLowerCase().includes(q)));
    let labs = (st.listing.labs || []).filter((l) => !q || l.file.toLowerCase().includes(q));
    if (st.state !== 'all') labs = labs.filter((l) => stateOf(l.path).key === st.state);
    const byName = (a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
    const cmp = {
      'name-asc': (a, b) => byName(a.n, b.n), 'name-desc': (a, b) => byName(b.n, a.n),
      new: (a, b) => (b.t || 0) - (a.t || 0) || byName(a.n, b.n), old: (a, b) => (a.t || 0) - (b.t || 0) || byName(a.n, b.n),
    }[st.sort];
    const F = folders.map((f) => ({ kind: 'folder', n: f.name, t: 0, item: f })).sort((a, b) => (st.sort === 'name-desc' ? byName(b.n, a.n) : byName(a.n, b.n)));
    const L = labs.map((l) => ({ kind: 'lab', n: labName(l.file), t: Number(l.umtime || 0), item: l })).sort(cmp);
    return st.state === 'all' ? [...F, ...L] : L;
  }

  // ---------- drawing ----------
  function draw() {
    crumbsEl.replaceChildren(...crumbParts(folder).map((c, i, a) => [
      i ? h('span', { class: 'sep' }, '/') : null,
      i === a.length - 1 ? h('span', { class: 'current' }, c.label) : h('a', { href: folderHref(c.path) }, c.label)]).flat().filter(Boolean));
    viewBtns.replaceChildren(
      h('button', { class: st.view === 'list' ? 'on' : '', title: 'List view', 'aria-label': 'List view', onclick: () => setView('list') }, icon('list', { size: 15 })),
      h('button', { class: st.view === 'grid' ? 'on' : '', title: 'Grid view', 'aria-label': 'Grid view', onclick: () => setView('grid') }, icon('grid', { size: 15 })));
    drawBulk();
    const items = visibleItems();
    listEl.className = `lab-list ${st.view}`;
    const rows = [];
    if (st.view === 'list') {
      const all = items.length && items.every((it) => st.sel.has(it.item.path));
      rows.push(h('div', { class: 'lab-row head' },
        h('input', { type: 'checkbox', 'aria-label': 'Select all', checked: all || undefined, disabled: !items.length || undefined,
          onchange: (e) => { for (const it of items) { if (e.target.checked) st.sel.add(it.item.path); else st.sel.delete(it.item.path); } draw(); } }),
        h('button', { class: 'col-sort', onclick: () => { st.sort = st.sort === 'name-asc' ? 'name-desc' : 'name-asc'; setPref('studio-labs-sort', st.sort); sortEl.value = st.sort; draw(); } },
          'Name', st.sort.startsWith('name') ? (st.sort === 'name-asc' ? ' ↓' : ' ↑') : ''),
        h('button', { class: 'col-sort', onclick: () => { st.sort = st.sort === 'new' ? 'old' : 'new'; setPref('studio-labs-sort', st.sort); sortEl.value = st.sort; draw(); } },
          'Modified', st.sort === 'new' ? ' ↓' : st.sort === 'old' ? ' ↑' : ''),
        h('span', {})));
    }
    if (folder !== '/' && !st.q) {
      rows.push(h('a', { class: `lab-row parent ${st.view === 'grid' ? 'tile' : ''}`, href: folderHref(parentOf(folder)) },
        h('span', {}), h('span', { class: 'name-cell' }, icon('chevronLeft', { size: 14 }), h('span', {}, 'Parent folder')), h('span', {}), h('span', {})));
    }
    for (const it of items) rows.push(it.kind === 'folder' ? folderRow(it.item) : labRow(it.item));
    if (!items.length) {
      rows.push(h('div', { class: 'empty-state small' }, h('p', {}, st.q || st.state !== 'all' ? 'Nothing matches these filters.' : 'This folder is empty. Create a lab or import one.')));
    }
    listEl.replaceChildren(...rows);
    drawDetail();
  }

  function setView(v) { st.view = v; setPref('studio-labs-view', v); draw(); }

  function check(path) {
    return h('input', { type: 'checkbox', 'aria-label': 'Select', checked: st.sel.has(path) || undefined,
      onclick: (e) => e.stopPropagation(),
      onchange: (e) => { if (e.target.checked) st.sel.add(path); else st.sel.delete(path); draw(); } });
  }

  function folderRow(f) {
    const go = () => { location.hash = folderHref(f.path); };
    const more = h('button', { class: 'icon-btn', title: 'Folder actions', 'aria-label': `Actions for ${f.name}`,
      onclick: (e) => { e.stopPropagation(); folderMenu(f, e.currentTarget); } }, icon('dots', { size: 16 }));
    const cls = `lab-row folder ${st.sel.has(f.path) ? 'checked' : ''} ${st.view === 'grid' ? 'tile' : ''}`;
    return h('div', { class: cls, tabindex: '0', onclick: go, onkeydown: (e) => { if (e.key === 'Enter') go(); },
      oncontextmenu: (e) => { e.preventDefault(); folderMenu(f, null, e); } },
      check(f.path),
      h('span', { class: 'name-cell' }, h('span', { class: 'item-icon folder-ico' }, icon('folder', { size: 18 })),
        h('span', { class: 'name-stack' }, h('span', { class: 'item-name' }, f.name), h('span', { class: 'item-path' }, f.path))),
      h('span', { class: 'muted' }, 'Folder'),
      h('span', { class: 'row-actions' }, more));
  }

  function labRow(l) {
    const s = stateOf(l.path);
    const more = h('button', { class: 'icon-btn', title: 'Lab actions', 'aria-label': `Actions for ${labName(l.file)}`,
      onclick: (e) => { e.stopPropagation(); labMenu(l, e.currentTarget); } }, icon('dots', { size: 16 }));
    const badge = s.key === 'running' ? h('span', { class: 'state running' }, h('i'), `${s.running} running`)
      : s.key === 'open' ? h('span', { class: 'state open' }, h('i'), 'Open, nodes stopped') : null;
    const cls = `lab-row lab ${st.active === l.path ? 'active' : ''} ${st.sel.has(l.path) ? 'checked' : ''} ${st.view === 'grid' ? 'tile' : ''}`;
    return h('div', { class: cls, tabindex: '0', 'data-path': l.path,
      onclick: () => { st.active = l.path; draw(); },
      ondblclick: () => openLab(l),
      onkeydown: (e) => { if (e.key === 'Enter') openLab(l); else if (e.key === ' ') { e.preventDefault(); st.active = l.path; draw(); } },
      oncontextmenu: (e) => { e.preventDefault(); st.active = l.path; draw(); labMenu(l, null, e); } },
      check(l.path),
      h('span', { class: 'name-cell' }, h('span', { class: `item-icon lab-ico ${s.key}` }, icon('layers', { size: 18 })),
        h('span', { class: 'name-stack' }, h('span', { class: 'item-name' }, labName(l.file)), h('span', { class: 'item-path' }, l.path), badge)),
      h('span', { class: 'muted mtime' }, (l.mtime || '').replace(/\s+/g, ' ')),
      h('span', { class: 'row-actions' },
        h('button', { class: 'btn link sm', onclick: (e) => { e.stopPropagation(); openLab(l); } }, s.sess ? 'Join' : 'Open'), more));
  }

  function drawBulk() {
    const n = st.sel.size;
    bulkEl.hidden = !n;
    if (!n) return;
    bulkEl.replaceChildren(h('b', {}, `${n} selected`),
      h('button', { class: 'btn ghost sm', onclick: () => moveItems([...st.sel]) }, icon('move', { size: 14 }), 'Move'),
      h('button', { class: 'btn ghost sm', onclick: () => exportItems([...st.sel]) }, icon('upload', { size: 14 }), 'Export'),
      h('button', { class: 'btn ghost sm danger', onclick: () => deleteItems([...st.sel]) }, icon('trash', { size: 14 }), 'Delete'),
      h('span', { class: 'spacer' }),
      h('button', { class: 'btn link sm', onclick: () => { st.sel.clear(); draw(); } }, 'Clear selection'));
  }

  function drawDetail() {
    const lab = st.active && (st.listing.labs || []).find((l) => l.path === st.active);
    if (!lab) {
      const nf = (st.listing.folders || []).filter((f) => f.name !== '..').length;
      const nl = (st.listing.labs || []).length;
      const running = (st.listing.labs || []).filter((l) => stateOf(l.path).key === 'running').length;
      const name = folder === '/' ? 'Workspace' : folder.split('/').pop();
      detail.replaceChildren(
        h('div', { class: 'detail-head' }, h('h2', {}, 'Current folder'), h('p', { class: 'muted' }, 'Workspace location')),
        h('div', { class: 'detail-empty' },
          h('span', { class: 'big-ico' }, icon('folder', { size: 34 })),
          h('h3', {}, name), h('code', {}, folder),
          h('p', { class: 'muted' }, `${nl} lab${nl === 1 ? '' : 's'} · ${nf} folder${nf === 1 ? '' : 's'}${running ? ` · ${running} running` : ''}`),
          h('p', { class: 'muted small' }, 'Select a lab to see its topology and details. Double-click to open it.')));
      return;
    }
    const s = stateOf(lab.path);
    const pv = previews.get(lab.path);
    const pvBox = h('div', { class: 'preview-box' });
    let stats = null; let info = {};
    if (pv && pv !== 'fail' && !(pv instanceof Promise)) {
      const svg = renderPreview(pv);
      pvBox.append(svg || h('p', { class: 'muted small' }, 'This lab has no nodes yet.'));
      stats = previewStats(pv);
      info = pv.labinfo || {};
    } else if (pv === 'fail') {
      pvBox.append(h('p', { class: 'muted small' }, 'Preview unavailable.'));
    } else {
      pvBox.append(h('div', { class: 'spinner', 'aria-label': 'Loading preview' }));
      loadPreview(lab.path);
    }
    const actions = h('div', { class: 'detail-actions' },
      h('button', { class: 'btn primary', onclick: () => openLab(lab) }, icon('chevronRight', { size: 15 }), s.sess ? 'Join lab' : 'Open lab'));
    if (s.key === 'running') actions.append(h('button', { class: 'btn ghost', onclick: () => stopLab(lab, s.sess) }, icon('stop', { size: 14 }), 'Stop all'));
    if (s.sess) actions.append(h('button', { class: 'btn ghost', onclick: () => closeLab(lab, s.sess) }, icon('power', { size: 14 }), 'Close & wipe'));
    actions.append(h('button', { class: 'icon-btn bordered', title: 'More actions', 'aria-label': 'More actions', onclick: (e) => labMenu(lab, e.currentTarget) }, icon('dots', { size: 16 })));

    const meta = [
      ['State', s.key === 'running' ? `${s.running} of ${s.total} nodes running` : s.key === 'open' ? 'Open, nodes stopped' : 'Not open'],
      stats ? ['Nodes', String(stats.nodes)] : null,
      stats ? ['Links', String(stats.links)] : null,
      stats && stats.networks ? ['Networks', String(stats.networks)] : null,
      info.author ? ['Author', info.author] : null,
      info.version ? ['Version', String(info.version)] : null,
      ['Modified', (lab.mtime || '').replace(/\s+/g, ' ')],
      ['File', lab.path],
    ].filter(Boolean);
    detail.replaceChildren(
      h('div', { class: 'detail-head' },
        h('h2', {}, labName(lab.file)),
        h('p', { class: 'muted' }, s.key === 'running' ? h('span', { class: 'state running' }, h('i'), `${s.running} running`) : 'Lab')),
      pvBox, actions,
      info.description ? h('p', { class: 'detail-desc' }, info.description) : null,
      h('dl', { class: 'detail-meta' }, ...meta.map(([k, v]) => [h('dt', {}, k), h('dd', {}, v)]).flat()));
  }

  function loadPreview(path) {
    if (previews.has(path)) return;
    const p = api.labPreview(path).then((d) => { previews.set(path, d || 'fail'); }, () => { previews.set(path, 'fail'); })
      .then(() => { if (!destroyed && st.active === path) drawDetail(); });
    previews.set(path, p);
  }

  // ---------- menus ----------
  function labMenu(l, anchor, ev) {
    const s = stateOf(l.path);
    popMenu(anchor, [
      { label: s.sess ? 'Join lab' : 'Open lab', icon: icon('chevronRight', { size: 14 }), fn: () => openLab(l) },
      s.key === 'running' ? { label: 'Stop all nodes', icon: icon('stop', { size: 14 }), fn: () => stopLab(l, s.sess) } : null,
      s.sess ? { label: 'Close & wipe', icon: icon('power', { size: 14 }), fn: () => closeLab(l, s.sess) } : null,
      { sep: true },
      { label: 'Rename', icon: icon('edit', { size: 14 }), fn: () => renameLab(l) },
      { label: 'Clone', icon: icon('copy', { size: 14 }), fn: () => cloneLab(l) },
      { label: 'Move to…', icon: icon('move', { size: 14 }), fn: () => moveItems([l.path]) },
      { label: 'Export', icon: icon('upload', { size: 14 }), fn: () => exportItems([l.path]) },
      { sep: true },
      { label: 'Delete', icon: icon('trash', { size: 14 }), danger: true, fn: () => deleteItems([l.path]) },
    ], ev ? { x: ev.clientX, y: ev.clientY } : undefined);
  }

  function folderMenu(f, anchor, ev) {
    popMenu(anchor, [
      { label: 'Open folder', icon: icon('folder', { size: 14 }), fn: () => { location.hash = folderHref(f.path); } },
      { sep: true },
      { label: 'Rename', icon: icon('edit', { size: 14 }), fn: () => renameFolder(f) },
      { label: 'Move to…', icon: icon('move', { size: 14 }), fn: () => moveItems([f.path]) },
      { label: 'Export', icon: icon('upload', { size: 14 }), fn: () => exportItems([f.path]) },
      { sep: true },
      { label: 'Delete', icon: icon('trash', { size: 14 }), danger: true, fn: () => deleteItems([f.path]) },
    ], ev ? { x: ev.clientX, y: ev.clientY } : undefined);
  }

  // ---------- actions ----------
  const isLab = (p) => p.endsWith('.unl');
  const nameOf = (p) => (isLab(p) ? labName(p.split('/').pop()) : p.split('/').pop());

  async function run(fn, ok) {
    try { await fn(); if (ok) toast(ok, 'success'); } catch (e) { toast(errorText(e), 'error'); }
    load();
  }

  async function openLab(l) {
    const s = stateOf(l.path);
    try {
      if (s.sess) await api.joinLab(s.sess.session);
      else await api.openLab(l.path);
      location.hash = '#/lab';
    } catch (e) { toast(errorText(e), 'error'); }
  }

  function stopLab(l, sess) { run(() => api.stopLab(sess.session), `Stopping all nodes in ${labName(l.file)}`); }

  async function closeLab(l, sess) {
    const ok = await confirmDialog('Close and wipe lab?',
      `This stops every node in "${labName(l.file)}", wipes their running state and closes the lab session. Saved startup configs and the lab file are kept.`, 'Close & wipe');
    if (ok) run(() => api.destroyLab(sess.session), 'Lab closed');
  }

  async function newFolder() {
    const v = await formDialog({ title: 'New folder', submit: 'Create', fields: [{ name: 'name', label: 'Folder name', value: '', placeholder: 'e.g. CCNP' }] });
    if (v && v.name.trim()) run(() => api.addFolder(folder, v.name.trim()), 'Folder created');
  }

  async function newLab() {
    const v = await formDialog({ title: 'New lab', submit: 'Create and open', fields: [{ name: 'name', label: 'Lab name', value: '', placeholder: 'e.g. OSPF multi-area' }] });
    if (!v || !v.name.trim()) return;
    try {
      await api.createLab(folder, v.name.trim());
      await api.openLab(joinPath(folder, v.name.trim() + '.unl'));
      location.hash = '#/lab';
    } catch (e) { toast(errorText(e), 'error'); load(); }
  }

  async function renameLab(l) {
    const v = await formDialog({ title: 'Rename lab', submit: 'Rename', fields: [{ name: 'name', label: 'New name', value: labName(l.file) }] });
    if (!v || !v.name.trim() || v.name.trim() === labName(l.file)) return;
    const next = joinPath(parentOf(l.path), v.name.trim() + '.unl');
    await run(() => api.renameLab(l.path, v.name.trim()), 'Lab renamed');
    if (st.active === l.path) { st.active = next; previews.delete(l.path); }
  }

  function cloneLab(l) { run(() => api.cloneLab(l.path, `${labName(l.file)}_copy_${Date.now().toString(36)}`), 'Lab cloned'); }

  async function renameFolder(f) {
    const v = await formDialog({ title: 'Rename folder', submit: 'Rename', fields: [{ name: 'name', label: 'New name', value: f.name }] });
    if (v && v.name.trim() && v.name.trim() !== f.name) run(() => api.moveFolder(f.path, joinPath(parentOf(f.path), v.name.trim())), 'Folder renamed');
  }

  async function moveItems(paths) {
    if (!paths.length) return;
    const options = await folderOptions(paths);
    const v = await formDialog({ title: paths.length > 1 ? `Move ${paths.length} items` : `Move "${nameOf(paths[0])}"`, submit: 'Move',
      fields: [{ name: 'dest', label: 'Destination folder', type: 'select', options, value: folder }] });
    if (!v || v.dest === folder) return;
    const dest = v.dest;
    await run(async () => {
      const res = await Promise.allSettled(paths.map((p) => (isLab(p) ? api.moveLab(p, dest) : api.moveFolder(p, joinPath(dest, p.split('/').pop())))));
      const bad = res.filter((r) => r.status === 'rejected');
      if (bad.length) throw new Error(`${bad.length} of ${paths.length} could not be moved: ${errorText(bad[0].reason)}`);
    }, `Moved to ${dest === '/' ? 'Workspace' : dest}`);
    st.sel.clear();
  }

  // Every folder in the workspace (a few levels deep), minus the ones being moved.
  async function folderOptions(moving) {
    const out = { '/': 'Workspace (top level)' };
    const queue = [{ path: '/', depth: 0 }];
    while (queue.length) {
      const { path, depth } = queue.shift();
      let l;
      try { l = await api.folder(path); } catch { continue; }
      for (const f of (l && l.folders) || []) {
        if (f.name === '..' || moving.some((m) => f.path === m || f.path.startsWith(m + '/'))) continue;
        out[f.path] = '   '.repeat(depth + 1) + f.path;
        if (depth < 3) queue.push({ path: f.path, depth: depth + 1 });
      }
    }
    return out;
  }

  async function deleteItems(paths) {
    if (!paths.length) return;
    const busy = paths.filter((p) => isLab(p) && stateOf(p).sess);
    const label = paths.length === 1 ? `"${nameOf(paths[0])}"` : `${paths.length} items`;
    const ok = await confirmDialog(`Delete ${label}?`,
      `${paths.some((p) => !isLab(p)) ? 'Folders are deleted with everything inside them. ' : ''}This cannot be undone.${busy.length ? ` Close open lab sessions first: ${PLATFORM} refuses to delete a lab that is open.` : ''}`, 'Delete');
    if (!ok) return;
    await run(async () => {
      const res = await Promise.allSettled(paths.map((p) => (isLab(p) ? api.deleteLab(p) : api.deleteFolder(p))));
      const bad = res.filter((r) => r.status === 'rejected');
      if (bad.length) throw new Error(`${bad.length} of ${paths.length} could not be deleted: ${errorText(bad[0].reason)}`);
    }, paths.length === 1 ? 'Deleted' : `Deleted ${paths.length} items`);
    for (const p of paths) st.sel.delete(p);
  }

  async function exportItems(paths) {
    if (!paths.length) { toast('Tick the labs or folders to export first.', 'info'); return; }
    try {
      const url = await api.exportItems(folder, paths);
      if (!url) throw new Error('Export failed');
      const a = h('a', { href: url, download: '' });
      document.body.append(a); a.click(); a.remove();
      toast('Export ready, downloading', 'success');
    } catch (e) { toast(errorText(e), 'error'); }
  }

  async function importFiles(files) {
    files = files.filter((f) => /\.(zip|unl)$/i.test(f.name));
    if (!files.length) { toast('Choose .zip or .unl lab files to import.', 'info'); return; }
    let done = 0; let failed = 0;
    const t = toast(`Importing ${files.length} file${files.length === 1 ? '' : 's'}…`, 'info', 60000);
    for (const f of files) {
      try { await api.importFile(folder, f); done++; } catch (e) { failed++; toast(`${f.name}: ${errorText(e)}`, 'error'); }
    }
    if (t && t.remove) t.remove();
    if (done) toast(`Imported ${done} file${done === 1 ? '' : 's'}`, 'success');
    fileInput.value = '';
    if (!failed || done) load();
  }

  // ---------- start ----------
  drawHealth();
  await load();
  checkHealth();
  const timer = setInterval(() => {
    if (destroyed || document.hidden) return;
    api.sessions().then((s) => {
      // Redraw only when something changed, so rows and the preview stay put.
      if (JSON.stringify(s || []) === JSON.stringify(st.sessions)) return;
      st.sessions = s || [];
      draw();
    }).catch(() => {});
  }, 5000);
  return { destroy() { destroyed = true; clearInterval(timer); } };
}

function crumbParts(folder) {
  const out = [{ label: 'Workspace', path: '/' }];
  let acc = '';
  for (const part of folder.split('/').filter(Boolean)) { acc += '/' + part; out.push({ label: part, path: acc }); }
  return out;
}
