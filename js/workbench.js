// Lab workbench: palette | canvas | inspector, console dock underneath.
import { api } from './api.js';
import { h, toast, errorText, formDialog, confirmDialog, iconUrl, debounce } from './ui.js';
import { setCrumbs, setTopActions } from './app.js';
import { buildModel, statusOf, freeInterfaces, hasQuality, parseTextObject, buildTextData } from './model.js';
import { Canvas } from './canvas.js';
import { TrafficFlow } from './traffic.js';
import { ConsoleDock } from './consoles.js';
import { IS4, ISEVE, PLATFORM } from './flavor.js';
import { icon, categorize, deviceGlyph, categoryOfGlyph, CATEGORIES, artUrl } from './icons.js';

// Colored device tile used in the palette, menus and inspector.
function deviceTile(glyph, size = 30) {
  const url = artUrl(glyph);
  if (url) return h('img', { class: 'dev-tile dev-art', src: url, alt: '', width: size, height: size, draggable: 'false' });
  return h('span', { class: `dev-tile cat-${categoryOfGlyph(glyph)}`, style: { width: size + 'px', height: size + 'px' } },
    icon(glyph, { size: Math.round(size * 0.6) }));
}

function templateGlyph(t) {
  return deviceGlyph({ template: t.key, image: t.label, icon: '' });
}

const QUALITY_FIELDS = [
  ['delay', 'Latency (ms)', 0, 10000, 1],
  ['jitter', 'Jitter (ms)', 0, 10000, 1],
  ['loss', 'Packet loss (%)', 0, 100, 0.1],
  ['bandwidth', 'Bandwidth (kbit/s)', 0, 100000000, 1],
];

export class Workbench {
  constructor(root, app) {
    this.root = root;
    this.app = app;
    this.model = null;
    this.timers = [];
    this.busy = new Set();
    this.templates = null;
  }

  async init() {
    const user = await api.auth();
    this.app.user = user;
    if (!user.lab) {
      this.root.replaceChildren(h('div', { class: 'empty-state' },
        h('h2', {}, 'No lab is open'), h('p', {}, 'Pick a lab from your list to open it here.'),
        h('a', { class: 'btn primary', href: '#/' }, 'Go to labs')));
      return;
    }
    this._layout();
    await this.reload({ fit: true });
    this._toolbar();
    this._applyLock(this._lockStored());
    this._applyPanels();
    this.timers.push(setInterval(() => this.pollStatus(), 3000));
    this._keys = (e) => this._onKey(e);
    document.addEventListener('keydown', this._keys);
    this._loadPalette();
  }

  destroy() {
    this.timers.forEach(clearInterval);
    if (this.dock) this.dock.destroy();
    document.removeEventListener('keydown', this._keys);
    this._closeMenu();
    this._closeAddMenu();
    if (this.flow) this.flow.destroy();
  }

  // ---------- layout ----------
  _layout() {
    this.paletteEl = h('aside', { class: 'palette', 'aria-label': 'Node palette' },
      h('div', { class: 'panel-head' }, h('h2', {}, 'Nodes'),
        h('button', { class: 'icon-btn', title: 'Hide devices panel ([)', onclick: () => this.togglePanel('palette') }, icon('chevronLeft', { size: 15 }))),
      h('input', { class: 'search', type: 'search', placeholder: 'Search devices', 'aria-label': 'Search devices',
        oninput: (e) => this._filterPalette(e.target.value) }),
      h('div', { class: 'palette-list' }, h('p', { class: 'muted pad' }, 'Loading devices…')));
    this.inspectorEl = h('aside', { class: 'inspector', 'aria-label': 'Details' });
    const stage = h('div', { class: 'stage' });
    this.canvasWrap = h('div', { class: 'canvas-wrap' });
    this.toolbarEl = h('div', { class: 'canvas-toolbar' });
    this.hintEl = h('div', { class: 'canvas-hint', hidden: true });
    this.canvasWrap.append(this.toolbarEl, this.hintEl);
    stage.append(this.canvasWrap);
    const wb = h('div', { class: 'workbench' }, this.paletteEl, stage, this.inspectorEl);
    this.wbEl = wb;
    this.root.append(wb);
    this.dock = new ConsoleDock(stage, { onToggle: () => {} });

    this.canvas = new Canvas(this.canvasWrap, {
      onSelect: (sel, ev) => { this.renderInspector(sel); if (this.flow) this.flow.setSelected(sel, ev); },
      onMove: (n) => this._saveNodePos(n),
      onNetMove: (n) => this._safe(() => api.editNetwork({ id: n.id, left: Math.round(n.left), top: Math.round(n.top) })),
      onTextMove: (t) => this._saveText(t),
      onOpen: (n) => this.openConsole(n),
      onContext: (target, e) => this._contextMenu(target, e),
      onConnectPick: (node, e, stage) => this._pickInterface(node, e, stage),
      onConnect: (a, b) => this._connect(a, b),
      onConnectNetPicked: (net) => this._hint(`From ${net.name}. Now click a node and choose its interface.`),
      onDropTemplate: (t, x, y) => this.addNodeFromTemplate(t, x, y),
      onBackground: () => this._closeMenu(),
    });
  }

  _toolbar() {
    const btn = (ico, label, title, fn, cls = '') => h('button', { class: `tb ${cls} ${label ? '' : 'icon-only'}`, title, 'aria-label': title, onclick: fn },
      icon(ico, { size: 16 }), label ? h('span', {}, label) : null);
    this.addBtn = btn('plus', 'Add device', 'Add a device (A)', (e) => this.openAddMenu(e.currentTarget), 'primary');
    this.flowBtn = btn('flow', 'Packet flow', 'Show live packets on links, color-coded by protocol (P)', () => this.toggleFlow(), 'accent');
    this.connectBtn = btn('connect', 'Connect', 'Draw a link between two nodes, or a node and a network (C)', () => this.toggleConnect(), 'accent');
    this.netBtn = btn('cloud', 'Network', `Add a network: bridge, or a ${PLATFORM} cloud (pnet0 to pnet9) that reaches the outside`, () => this.addNetwork());
    this.paletteBtn = btn('panelLeft', '', 'Show or hide the devices panel ([)', () => this.togglePanel('palette'));
    this.lockBtn = btn('lock', '', 'Lock the topology: no moving, adding, linking or deleting (L)', () => this.toggleLock());
    this.lockBadge = h('button', { class: 'lock-badge', hidden: true, title: 'Click to unlock (L)', onclick: () => this.toggleLock() }, icon('lock', { size: 13 }), 'Topology locked');
    this.canvasWrap.append(this.lockBadge);
    this.inspectorBtn = btn('panelRight', '', 'Show or hide the details panel (])', () => this.togglePanel('inspector'));
    this.toolbarEl.replaceChildren(...[
      h('div', { class: 'tb-group' }, this.paletteBtn),
      h('div', { class: 'tb-group' }, this.addBtn, this.netBtn, this.connectBtn,
        btn('text', 'Text', 'Add a text annotation', () => this.addText())),
      h('div', { class: 'tb-group' },
        btn('play', 'Start all', 'Start every node', () => this.startAll(), 'go'),
        btn('stop', 'Stop all', 'Stop every node', () => this.stopAll()),
        btn('wipe', 'Wipe', 'Wipe every node back to its startup config', () => this.wipeAll())),
      api.linkwatchAvailable ? h('div', { class: 'tb-group' }, this.flowBtn) : null,
      h('div', { class: 'tb-group' },
        btn('minus', '', 'Zoom out', () => this.canvas.zoomBy(1 / 1.2)),
        btn('fit', '', 'Fit topology to view (F)', () => this.canvas.fit()),
        btn('plus', '', 'Zoom in', () => this.canvas.zoomBy(1.2)),
        btn('tag', '', 'Show or hide interface labels', (e) => { this.canvas.setLabels(!this.canvas.labels); e.currentTarget.classList.toggle('off', !this.canvas.labels); }),
        this.lockBtn),
      h('div', { class: 'tb-group tb-end' }, this.inspectorBtn),
    ].filter(Boolean));
    const info = this.model ? this.model.info : {};
    setCrumbs([{ label: 'Labs', href: '#/' }, { label: info.name || 'Lab' }]);
    setTopActions([
      h('button', { class: 'btn ghost sm', title: 'Reload the topology', onclick: () => this.reload() }, icon('refresh', { size: 15 }), 'Refresh'),
      h('button', { class: 'btn ghost sm', title: 'Open a console for every running node', onclick: () => this.openAllConsoles() }, icon('terminal', { size: 15 }), 'All consoles'),
    ]);
  }

  async reload({ fit = false } = {}) {
    const topo = await api.topology();
    this.model = buildModel(topo);
    this.model.texts = this.model.textObjects.map(parseTextObject);
    this.canvas.setModel(this.model, { keepView: !fit });
    // keep selection if it still exists
    const sel = this.canvas.selected;
    if (sel && !this._find(sel)) this.canvas.select(null);
    else this.renderInspector(sel);
    const info = this.model.info || {};
    setCrumbs([{ label: 'Labs', href: '#/' }, { label: info.name || 'Lab' }]);
  }

  async pollStatus() {
    if (!this.model || document.hidden) return;
    try {
      const st = await api.nodeStatus();
      if (this.canvas.updateStatus(st)) {
        const sel = this.canvas.selected;
        if (sel && sel.kind === 'node') this.renderInspector(sel);
      }
    } catch { /* transient */ }
  }

  _find(sel) {
    if (!sel || !this.model) return null;
    if (sel.kind === 'node') return this.model.nodes.get(Number(sel.id));
    if (sel.kind === 'net') return this.model.networks.get(Number(sel.id));
    if (sel.kind === 'link') return this.model.links.find((l) => l.id === sel.id);
    if (sel.kind === 'text') return (this.model.texts || []).find((t) => t.id === Number(sel.id));
    return null;
  }

  async _safe(fn, okMsg) {
    try {
      const r = await fn();
      if (okMsg) toast(okMsg, 'success');
      return r;
    } catch (e) {
      toast(errorText(e), 'error');
      return undefined;
    }
  }

  // ---------- node lifecycle ----------
  async nodeAction(node, action) {
    const verbs = { start: 'Starting', stop: 'Stopping', wipe: 'Wiping', export: 'Saving config of' };
    const fn = { start: api.startNode, stop: api.stopNode, wipe: api.wipeNode, export: api.exportNode }[action];
    if (action === 'start') { node.status = 1; this.canvas.updateStatus({}); this.canvas.render(); }
    const r = await this._safe(() => fn(node.id), `${verbs[action]} ${node.name}`);
    if (r !== undefined && action === 'start') setTimeout(() => this.reload(), 1500);
    this.pollStatus();
  }

  async startAll() {
    const nodes = [...this.model.nodes.values()].filter((n) => statusOf(n.status).key === 'stopped');
    if (!nodes.length) { toast('All nodes are already running', 'info'); return; }
    toast(`Starting ${nodes.length} node${nodes.length > 1 ? 's' : ''}`, 'info');
    for (const n of nodes) {
      try { await api.startNode(n.id); } catch (e) { toast(`${n.name}: ${errorText(e)}`, 'error'); }
    }
    this.reload();
  }

  async stopAll() {
    const ok = await confirmDialog('Stop all nodes?', 'Every running node in this lab will be stopped. Unsaved running configs are lost unless you save them first.', 'Stop all');
    if (!ok) return;
    await this._safe(() => api.stopLab(this.app.user.lab), 'Stopping all nodes');
    setTimeout(() => this.pollStatus(), 1500);
  }

  async wipeAll() {
    const ok = await confirmDialog('Wipe all nodes?', 'Wiping deletes each node\'s running state and NVRAM, so nodes boot from their startup config next time. Stop nodes first.', 'Wipe all');
    if (!ok) return;
    for (const n of this.model.nodes.values()) {
      try { await api.wipeNode(n.id); } catch (e) { toast(`${n.name}: ${errorText(e)}`, 'error'); }
    }
    toast('Nodes wiped', 'success');
  }

  openConsole(node) {
    if (statusOf(node.status).key === 'stopped') {
      toast(`${node.name} is stopped. Start it first.`, 'info');
      return;
    }
    this.dock.open(node);
  }

  popOutConsole(node) {
    if (statusOf(node.status).key === 'stopped') { toast(`${node.name} is stopped. Start it first.`, 'info'); return; }
    this.dock.popOutNode(node).catch((e) => toast(`${node.name}: ${errorText(e)}`, 'error'));
  }

  openAllConsoles() {
    const running = [...this.model.nodes.values()].filter((n) => statusOf(n.status).key === 'running');
    if (!running.length) { toast('No nodes are running', 'info'); return; }
    running.forEach((n) => this.dock.open(n));
  }

  async deleteNode(node) {
    if (!this._editable()) return;
    const ok = await confirmDialog(`Delete ${node.name}?`, 'The node and its links are removed from the lab. This cannot be undone.', 'Delete node');
    if (!ok) return;
    if (await this._safe(() => api.deleteNode(node.id), `${node.name} deleted`) !== undefined) {
      this.dock.close(node.id);
      this.canvas.select(null);
      this.reload();
    }
  }

  async editNode(node) {
    if (!this._editable()) return;
    const raw = node.raw || {};
    const fields = [{ name: 'name', label: 'Name', value: node.name }];
    if (raw.ram !== undefined) fields.push({ name: 'ram', label: 'RAM (MB)', type: 'number', value: raw.ram, min: 64 });
    if (raw.cpu !== undefined) fields.push({ name: 'cpu', label: 'vCPUs', type: 'number', value: raw.cpu, min: 1 });
    if (raw.ethernet !== undefined) fields.push({ name: 'ethernet', label: raw.type === 'iol' ? 'Ethernet groups (4 ports each)' : 'Ethernet interfaces', type: 'number', value: raw.ethernet, min: 1 });
    if (raw.serial !== undefined && raw.type === 'iol') fields.push({ name: 'serial', label: 'Serial groups', type: 'number', value: raw.serial, min: 0 });
    const v = await formDialog({ title: `Edit ${node.name}`, fields,
      message: statusOf(node.status).key !== 'stopped' ? 'Hardware changes apply the next time the node starts.' : undefined });
    if (!v) return;
    const params = { id: node.id };
    for (const [k, val] of Object.entries(v)) params[k] = k === 'name' ? val.trim() : Number(val);
    if (await this._safe(() => api.editNode(params), 'Node updated') !== undefined) {
      this.dock.renameNode(node.id, params.name);
      this.reload();
    }
  }

  async _saveNodePos(node) {
    await this._safe(() => api.editNode({ id: node.id, left: Math.round(node.left), top: Math.round(node.top) }));
  }

  // ---------- palette ----------
  async _loadPalette() {
    const list = this.paletteEl.querySelector('.palette-list');
    try {
      const t = await api.templates();
      this.templates = Object.entries(t)
        .filter(([, label]) => !String(label).endsWith('.missing'))
        .map(([key, label]) => {
          const item = { key, label: String(label) };
          item.glyph = templateGlyph(item);
          item.cat = categoryOfGlyph(item.glyph) === 'other' ? categorize(`${key} ${label}`) : categoryOfGlyph(item.glyph);
          return item;
        })
        .sort((a, b) => a.label.localeCompare(b.label));
      this._filterPalette('');
    } catch (e) {
      list.replaceChildren(h('p', { class: 'muted pad' }, errorText(e)));
    }
  }

  _matches(q) {
    q = (q || '').toLowerCase().trim();
    return (this.templates || []).filter((t) => !q || t.label.toLowerCase().includes(q) || t.key.toLowerCase().includes(q));
  }

  _deviceItem(t, onPick, cls = 'palette-item') {
    return h('div', {
      class: cls, draggable: 'true', tabindex: '0', role: 'button',
      title: `${t.label}: drag onto the canvas, or click to add`,
      ondragstart: (e) => { e.dataTransfer.setData('application/x-pnet-template', t.key); e.dataTransfer.effectAllowed = 'copy'; this._closeAddMenu(); },
      onclick: onPick,
      onkeydown: (e) => { if (e.key === 'Enter') onPick(); },
    }, deviceTile(t.glyph, cls === 'palette-item' ? 28 : 40), h('span', { class: 'di-label' }, t.label));
  }

  _filterPalette(q) {
    const list = this.paletteEl.querySelector('.palette-list');
    if (!this.templates) return;
    const items = this._matches(q);
    list.replaceChildren();
    for (const c of CATEGORIES) {
      const inCat = items.filter((t) => t.cat === c.key);
      if (!inCat.length) continue;
      list.append(h('div', { class: 'palette-cat' }, icon(c.icon, { size: 13 }), c.label));
      for (const t of inCat) list.append(this._deviceItem(t, () => this.addNodeFromTemplate(t.key, null, null)));
    }
    if (!items.length) list.append(h('p', { class: 'muted pad' }, q ? 'No devices match.' : 'No images are installed on the server.'));
  }

  // ---------- add device popup ----------
  openAddMenu(anchor, at) {
    if (this._addMenu) { this._closeAddMenu(); return; }
    if (!this._editable()) return;
    if (!this.templates) { toast('Devices are still loading', 'info'); return; }
    let cat = 'all';
    const search = h('input', { class: 'search', type: 'search', placeholder: 'Search devices…', 'aria-label': 'Search devices' });
    const chips = h('div', { class: 'add-chips', role: 'tablist' });
    const grid = h('div', { class: 'add-grid' });
    const pick = (t) => { this._closeAddMenu(); this.addNodeFromTemplate(t.key, at ? at.x : null, at ? at.y : null); };
    const draw = () => {
      const items = this._matches(search.value).filter((t) => cat === 'all' || t.cat === cat);
      grid.replaceChildren(...items.map((t) => this._deviceItem(t, () => pick(t), 'add-item')));
      if (!items.length) grid.append(h('p', { class: 'muted pad' }, 'No devices match.'));
      for (const b of chips.children) b.classList.toggle('on', b.dataset.cat === cat);
    };
    const present = new Set(this.templates.map((t) => t.cat));
    const chipDefs = [{ key: 'all', label: 'All', icon: 'layers' }, ...CATEGORIES.filter((c) => present.has(c.key))];
    for (const c of chipDefs) {
      chips.append(h('button', { class: 'chip', 'data-cat': c.key, role: 'tab', onclick: () => { cat = c.key; draw(); search.focus(); } },
        icon(c.icon, { size: 14 }), c.label));
    }
    search.addEventListener('input', draw);
    search.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { const first = this._matches(search.value).filter((t) => cat === 'all' || t.cat === cat)[0]; if (first) pick(first); }
      if (e.key === 'Escape') this._closeAddMenu();
    });
    const pop = h('div', { class: 'add-menu', role: 'dialog', 'aria-label': 'Add device' },
      h('div', { class: 'add-head' }, h('span', { class: 'add-search-ico' }, icon('search', { size: 16 })), search,
        h('button', { class: 'icon-btn', title: 'Close', onclick: () => this._closeAddMenu() }, icon('close', { size: 15 }))),
      chips, grid,
      h('div', { class: 'add-foot muted' }, at ? 'The device is placed where you right-clicked.' : 'Click to add at the center, or drag onto the canvas.'));
    document.body.append(pop);
    const r = anchor ? anchor.getBoundingClientRect() : null;
    const pr = pop.getBoundingClientRect();
    const left = at && at.clientX !== undefined ? at.clientX : r ? r.left : 100;
    const top = at && at.clientY !== undefined ? at.clientY : r ? r.bottom + 6 : 100;
    pop.style.left = Math.max(8, Math.min(left, window.innerWidth - pr.width - 8)) + 'px';
    pop.style.top = Math.max(8, Math.min(top, window.innerHeight - pr.height - 8)) + 'px';
    this._addMenu = pop;
    if (this.addBtn) this.addBtn.classList.add('on');
    draw();
    search.focus();
    setTimeout(() => {
      this._addOutside = (e) => { if (!pop.contains(e.target) && e.target !== anchor && !(anchor && anchor.contains(e.target))) this._closeAddMenu(); };
      document.addEventListener('pointerdown', this._addOutside);
    }, 0);
  }

  _closeAddMenu() {
    if (this._addMenu) { this._addMenu.remove(); this._addMenu = null; }
    if (this._addOutside) { document.removeEventListener('pointerdown', this._addOutside); this._addOutside = null; }
    if (this.addBtn) this.addBtn.classList.remove('on');
  }

  async addNodeFromTemplate(key, x, y) {
    if (!this._editable()) return;
    let tpl;
    try { tpl = await api.template(key); } catch (e) { toast(errorText(e), 'error'); return; }
    const opts = (tpl && tpl.options) || {};
    const fields = [];
    const val = (k) => (opts[k] ? opts[k].value : undefined);
    fields.push({ name: 'name', label: 'Name', value: val('name') || key });
    if (opts.image && opts.image.options) fields.push({ name: 'image', label: 'Image', type: 'select', value: val('image'), options: opts.image.options });
    fields.push({ name: 'count', label: 'How many', type: 'number', value: 1, min: 1, max: 20 });
    if (opts.ram) fields.push({ name: 'ram', label: 'RAM (MB)', type: 'number', value: val('ram'), min: 64 });
    if (opts.cpu) fields.push({ name: 'cpu', label: 'vCPUs', type: 'number', value: val('cpu'), min: 1 });
    if (opts.ethernet) fields.push({ name: 'ethernet', label: 'Ethernet', type: 'number', value: val('ethernet'), min: 1 });
    const v = await formDialog({ title: `Add ${tpl.description || (opts.description && opts.description.value) || key}`, fields, submit: 'Add to lab' });
    if (!v) return;
    if (x === null) {
      const r = this.canvas.svg.getBoundingClientRect();
      const p = this.canvas.toWorld(r.left + r.width / 2, r.top + r.height / 2);
      x = Math.round(p.x); y = Math.round(p.y);
    }
    const params = {};
    for (const [k, o] of Object.entries(opts)) if (o && o.value !== undefined) params[k] = o.value;
    Object.assign(params, {
      template: key, type: params.type || val('type'), name: v.name.trim() || key,
      left: x, top: y, count: Number(v.count) || 1, numberNodes: Number(v.count) || 1, postfix: Number(v.count) > 1 ? 1 : 0,
    });
    for (const k of ['image', 'ram', 'cpu', 'ethernet']) if (v[k] !== undefined) params[k] = k === 'image' ? v[k] : Number(v[k]);
    if (await this._safe(() => api.addNode(params), `${params.name} added`) !== undefined) this.reload();
  }

  // ---------- networks ----------
  async addNetwork() {
    if (!this._editable()) return;
    let types;
    try { types = await api.networkTypes(); } catch (e) { toast(errorText(e), 'error'); return; }
    const label = (t) => {
      const m = /^(pnet|nat)(\d+)$/.exec(t);
      if (m && m[1] === 'pnet') return m[2] === '0' ? 'Management, Cloud0 (pnet0)' : `Cloud${m[2]} (pnet${m[2]})`;
      if (m) return `NAT ${m[2]} (${t})`;
      return { bridge: 'Bridge (switch between nodes)', dot1q: '802.1Q trunk', internal: 'Internal', router: 'Router', wireless: 'Wireless' }[t] || t;
    };
    const keys = Object.keys(types);
    if (!keys.length) { toast(`${PLATFORM} offered no network types`, 'error'); return; }
    // Clouds first: they are what this button is mostly for.
    keys.sort((x, y) => (/^pnet/.test(y) - /^pnet/.test(x)) || x.localeCompare(y, undefined, { numeric: true }));
    const options = Object.fromEntries(keys.map((k) => [k, label(k)]));
    const def = keys.includes('pnet0') ? 'pnet0' : keys[0];
    const v = await formDialog({
      title: 'Add network', submit: 'Add',
      message: `Clouds (pnet0 to pnet9) bridge nodes to the ${PLATFORM} server's own network ports. Bridge networks only join nodes inside the lab.`,
      fields: [
        { name: 'type', label: 'Type', type: 'select', options, value: def },
        { name: 'name', label: 'Name', value: '', placeholder: 'Defaults to the type name' },
      ],
    });
    if (!v) return;
    const rect = this.canvas.svg.getBoundingClientRect();
    const c = this.canvas.toWorld(rect.left + rect.width / 2, rect.top + rect.height / 2);
    const name = v.name.trim() || (/^pnet0$/.test(v.type) ? 'Management' : /^pnet\d+$/.test(v.type) ? 'Cloud' + v.type.slice(4) : v.type === 'bridge' ? 'Net' : v.type);
    const params = { name, type: v.type, left: Math.round(c.x), top: Math.round(c.y), visibility: 1, count: 1, postfix: 0 };
    if (await this._safe(() => api.addNetwork(params), `${name} added. Use Connect to attach nodes.`) !== undefined) this.reload();
  }

  // ---------- links ----------
  toggleConnect() {
    if (this.canvas.connect) { this.canvas.cancelConnect(); this._hint(null); this.connectBtn.classList.remove('on'); return; }
    if (!this._editable()) return;
    this.canvas.startConnect();
    this.connectBtn.classList.add('on');
    this._hint('Click a node and choose an interface, then click another node or a network. Press Esc to cancel.');
  }

  _hint(text) {
    this.hintEl.hidden = !text;
    this.hintEl.textContent = text || '';
  }

  _pickInterface(node, e, stage) {
    return new Promise((resolve) => {
      const free = freeInterfaces(node);
      if (!free.length) { toast(`${node.name} has no free interfaces`, 'error'); resolve(null); return; }
      const items = free.map((i) => ({ label: i.name, fn: () => resolve(i) }));
      this._menu(e.clientX, e.clientY, [{ header: `${node.name}: choose interface` }, ...items], () => resolve(null));
      if (stage === 'from') this._hint(`From ${node.name}. Now click the second node.`);
    });
  }

  async _connect(a, b) {
    this._hint(null);
    this.connectBtn.classList.remove('on');
    const net = a.network || b.network;
    if (net) {
      const end = a.network ? b : a;
      const r = await this._safe(() => api.attachInterface(end.node.id, end.iface.id, net.id),
        `Connected ${end.node.name} ${end.iface.name} to ${net.name}`);
      if (r !== undefined) this.reload();
      return;
    }
    if (a.node.id === b.node.id && a.iface.id === b.iface.id) return;
    const r = await this._safe(() => api.connect(a.node.id, a.iface.id, b.node.id, b.iface.id),
      `Linked ${a.node.name} ${a.iface.name} to ${b.node.name} ${b.iface.name}`);
    if (r !== undefined) this.reload();
  }

  async deleteLink(link) {
    if (!this._editable()) return;
    const desc = link.b ? `${link.a.node.name} ${link.a.iface.name} ↔ ${link.b.node.name} ${link.b.iface.name}` : `${link.a.node.name} ${link.a.iface.name}`;
    const ok = await confirmDialog('Delete link?', desc, 'Delete link');
    if (!ok) return;
    let r;
    if (link.kind === 'p2p') r = await this._safe(() => api.deleteNetwork(link.network.id), 'Link deleted');
    else if (link.kind === 'net') r = await this._safe(() => api.attachInterface(link.a.node.id, link.a.iface.id, ''), 'Link deleted');
    else { toast('Delete serial links from the classic interface', 'info'); return; }
    if (r !== undefined) { this.canvas.select(null); this.reload(); }
  }

  _endpoints(link) {
    const out = [{ node: link.a.node, iface: link.a.iface }];
    if (link.b && link.kind !== 'serial') out.push({ node: link.b.node, iface: link.b.iface });
    return out;
  }

  async applyQuality(link, values) {
    const q = {};
    for (const [k] of QUALITY_FIELDS) q[k] = values[k] === '' || values[k] === undefined ? '' : String(values[k]);
    let ok = true;
    for (const ep of this._endpoints(link)) {
      try { await api.setQuality(ep.node.id, ep.iface.id, q); } catch (e) { ok = false; toast(`${ep.node.name} ${ep.iface.name}: ${errorText(e)}`, 'error'); }
    }
    if (ok) toast(Object.values(q).some((v) => v !== '' && Number(v) !== 0) ? 'Link conditions applied' : 'Link conditions cleared', 'success');
    this.reload();
  }

  async setLinkState(link, up) {
    for (const ep of this._endpoints(link)) {
      try { await api.setSuspend(ep.node.id, ep.iface.id, up ? 0 : 1); } catch (e) { toast(errorText(e), 'error'); return; }
    }
    toast(up ? 'Link is up' : 'Link is down', 'success');
    this.reload();
  }

  async capture(node, iface) {
    if (statusOf(node.status).key !== 'running') { toast(`Start ${node.name} before capturing`, 'info'); return; }
    const name = `capture-${node.id}-${iface.id}`;
    if (ISEVE) {
      // Community EVE-NG: Wireshark runs on this computer via EVE's client
      // integration pack, which handles capture:// links.
      toast(`Opening Wireshark for ${node.name} ${iface.name}. Needs the EVE-NG client pack on this computer.`, 'info');
      location.href = api.captureLink(node.id, iface.id);
      return;
    }
    if (IS4) {
      // 4.x starts a Wireshark container and answers with its console link;
      // open the window now (inside the click) and point it there once ready.
      const w = window.open('', name, 'width=1200,height=800');
      const r = await this._safe(() => api.startCapture(node.id, iface.id));
      let link = r && r.message && typeof r.message === 'object' ? String(r.message.link || '') : '';
      try { const u = new URL(link, location.origin); link = u.origin === location.origin ? u.pathname + u.search + u.hash : ''; } catch { link = ''; }
      const ok = link.startsWith('/') && !link.startsWith('//');
      if (!ok) { if (w) w.close(); if (r !== undefined) toast(`${PLATFORM} did not return a capture link`, 'error'); return; }
      toast(`Starting Wireshark for ${node.name} ${iface.name}`, 'info');
      setTimeout(() => { if (w && !w.closed) w.location.href = link; else window.open(link, name, 'width=1200,height=800'); }, 2000);
      return;
    }
    // Open the window inside the click (popup blockers), then start the capture
    // container (can take a few seconds) and point the window at its console.
    const w = window.open('', name, 'width=1200,height=800');
    if (w) { try { w.document.title = 'Starting capture…'; w.document.body.style.cssText = 'font:14px system-ui;padding:24px;color:#555'; w.document.body.textContent = `Starting Wireshark for ${node.name} ${iface.name}…`; } catch { /* cross-origin leftover */ } }
    const r = await this._safe(() => api.startCapture(node.id, iface.id));
    if (r === undefined || (r && r.status && r.status !== 'success')) { if (w) w.close(); return; }
    const q = new URLSearchParams({ capture: '1', node: node.id, iface: iface.id, name: `${node.name} ${iface.name}` });
    const url = '/console/console.html?' + q.toString();
    if (w && !w.closed) w.location.href = url;
    else window.open(url, name, 'width=1200,height=800');
  }

  // ---------- text annotations ----------
  async addText() {
    if (!this._editable()) return;
    const v = await formDialog({ title: 'Add text', fields: [{ name: 'text', label: 'Text', value: '' }], submit: 'Add' });
    if (!v || !v.text.trim()) return;
    const r = this.canvas.svg.getBoundingClientRect();
    const p = this.canvas.toWorld(r.left + 80, r.top + 80);
    const params = { type: 'text', name: 'txt', data: buildTextData(v.text.trim(), p.x, p.y) };
    if (await this._safe(() => api.addText(params)) !== undefined) this.reload();
  }

  async editText(t) {
    if (!this._editable()) return;
    const v = await formDialog({ title: 'Edit text', fields: [{ name: 'text', label: 'Text', value: t.text }] });
    if (!v) return;
    t.text = v.text.trim();
    await this._saveText(t);
    this.reload();
  }

  async _saveText(t) {
    await this._safe(() => api.editText({ id: t.id, type: 'text', name: t.name || 'txt', data: buildTextData(t.text, t.left, t.top) }));
  }

  async deleteText(t) {
    if (!this._editable()) return;
    if (await this._safe(() => api.deleteText(t.id), 'Text deleted') !== undefined) { this.canvas.select(null); this.reload(); }
  }

  // ---------- inspector ----------
  // ---------- lock ----------
  _lockKey() {
    const i = (this.model && this.model.info) || {};
    return 'studio-lock:' + (i.id || i.path || i.filename || i.name || this.app.user.lab);
  }
  _lockStored() {
    try { const v = localStorage.getItem(this._lockKey()); if (v !== null) return v === '1'; } catch { /* storage off */ }
    return String((this.model && this.model.info && this.model.info.lock) || '0') === '1';
  }
  _applyLock(on) {
    this.locked = !!on;
    this.canvas.setLocked(this.locked);
    if (this.canvas.connect && this.locked) this.toggleConnect();
    this.lockBtn.classList.toggle('locked', this.locked);
    this.lockBtn.classList.toggle('on', this.locked);
    this.lockBtn.replaceChildren(icon(this.locked ? 'lock' : 'unlock', { size: 16 }));
    this.lockBtn.title = this.locked ? 'Unlock the topology (L)' : 'Lock the topology: no moving, adding, linking or deleting (L)';
    this.lockBtn.setAttribute('aria-pressed', String(this.locked));
    this.lockBadge.hidden = !this.locked;
    for (const b of [this.addBtn, this.netBtn, this.connectBtn]) b.disabled = this.locked;
    if (this.paletteEl) this.paletteEl.classList.toggle('locked', this.locked);
    if (this.model) this.renderInspector(this.canvas.selected);
  }
  toggleLock() {
    this._applyLock(!this.locked);
    try { localStorage.setItem(this._lockKey(), this.locked ? '1' : '0'); } catch { /* storage off */ }
    toast(this.locked ? 'Topology locked. Nodes can still be started, stopped and opened.' : 'Topology unlocked', 'info');
  }
  _editable() {
    if (!this.locked) return true;
    toast('The topology is locked. Unlock it (L) to change it.', 'info');
    return false;
  }

  // ---------- multi-selection ----------
  _selectedNodes() { return this.canvas.selection().filter((x) => x.kind === 'node').map((x) => x.obj); }

  async startNodes(nodes) {
    const todo = nodes.filter((n) => statusOf(n.status).key === 'stopped');
    if (!todo.length) { toast('The selected nodes are already running', 'info'); return; }
    toast(`Starting ${todo.length} node${todo.length > 1 ? 's' : ''}`, 'info');
    for (const n of todo) { try { await api.startNode(n.id); } catch (e) { toast(`${n.name}: ${errorText(e)}`, 'error'); } }
    this.reload();
  }
  async stopNodes(nodes) {
    const todo = nodes.filter((n) => statusOf(n.status).key !== 'stopped');
    if (!todo.length) { toast('The selected nodes are already stopped', 'info'); return; }
    for (const n of todo) { try { await api.stopNode(n.id); } catch (e) { toast(`${n.name}: ${errorText(e)}`, 'error'); } }
    toast(`Stopping ${todo.length} node${todo.length > 1 ? 's' : ''}`, 'success');
    setTimeout(() => this.pollStatus(), 1500);
  }
  async deleteSelection() {
    if (!this._editable()) return;
    const sel = this.canvas.selection();
    const running = sel.filter((x) => x.kind === 'node' && statusOf(x.obj.status).key !== 'stopped');
    const del = sel.filter((x) => !running.includes(x));
    if (!del.length) { toast('Stop the selected nodes before deleting them', 'info'); return; }
    const names = del.map((x) => x.obj.name || (x.kind === 'text' ? 'text' : '')).filter(Boolean);
    const ok = await confirmDialog(`Delete ${del.length} item${del.length > 1 ? 's' : ''}?`,
      `${names.slice(0, 8).join(', ')}${names.length > 8 ? '…' : ''} will be removed with their links. This cannot be undone.${running.length ? ` ${running.length} running node${running.length > 1 ? 's are' : ' is'} skipped.` : ''}`, 'Delete');
    if (!ok) return;
    let failed = 0;
    for (const x of del) {
      try {
        if (x.kind === 'node') { await api.deleteNode(x.obj.id); this.dock.close(x.obj.id); }
        else if (x.kind === 'net') await api.deleteNetwork(x.obj.id);
        else if (x.kind === 'text') await api.deleteText(x.obj.id);
      } catch (e) { failed++; toast(`${x.obj.name || 'Text'}: ${errorText(e)}`, 'error'); }
    }
    if (del.length - failed) toast(`${del.length - failed} item${del.length - failed > 1 ? 's' : ''} deleted`, 'success');
    this.canvas.select(null);
    this.reload();
  }
  _multiInspector() {
    const sel = this.canvas.selection();
    const nodes = sel.filter((x) => x.kind === 'node').map((x) => x.obj);
    const count = (k) => sel.filter((x) => x.kind === k).length;
    const running = nodes.filter((n) => statusOf(n.status).key !== 'stopped').length;
    const pill = (n, label) => (n ? h('span', { class: 'pill' }, `${n} ${label}${n > 1 ? 's' : ''}`) : null);
    return [
      h('div', { class: 'panel-head' }, h('div', {}, h('h2', {}, `${sel.length} selected`))),
      h('div', { class: 'insp-body' },
        h('div', { class: 'multi-kinds' }, pill(nodes.length, 'node'), pill(count('net'), 'network'), pill(count('text'), 'text'),
          nodes.length ? h('span', { class: `pill ${running ? 'running' : 'stopped'}` }, `${running} running`) : null),
        nodes.length ? h('div', { class: 'btn-row' },
          h('button', { class: 'btn primary sm', onclick: () => this.startNodes(nodes) }, icon('play', { size: 14 }), 'Start'),
          h('button', { class: 'btn ghost sm', onclick: () => this.stopNodes(nodes) }, icon('stop', { size: 14 }), 'Stop'),
          h('button', { class: 'btn ghost sm', onclick: () => nodes.filter((n) => statusOf(n.status).key !== 'stopped').forEach((n) => this.openConsole(n)) }, icon('terminal', { size: 14 }), 'Consoles')) : null,
        h('div', { class: 'btn-row' },
          h('button', { class: 'btn ghost sm', onclick: () => this.canvas.select(null) }, 'Clear selection'),
          h('button', { class: 'btn danger sm', disabled: this.locked || undefined, onclick: () => this.deleteSelection() }, icon('trash', { size: 14 }), 'Delete')),
        h('h3', {}, 'Items'),
        h('ul', { class: 'iface-list' }, ...sel.map((x) => h('li', {}, h('b', {}, x.obj.name || x.obj.text || 'Text'),
          h('span', { class: 'muted' }, x.kind === 'node' ? statusOf(x.obj.status).label : x.kind === 'net' ? 'network' : 'text')))),
        h('p', { class: 'muted small' }, this.locked
          ? 'The topology is locked, so the group can\'t be moved.'
          : 'Drag any of them to move the whole group. Shift-click adds or removes one; Shift-drag on the background draws a selection box; Cmd/Ctrl+A selects everything.')),
    ];
  }

  renderInspector(sel) {
    const el = this.inspectorEl;
    if (this.canvas.multi.size > 1) { el.replaceChildren(...this._multiInspector()); return; }
    const obj = this._find(sel);
    if (!obj) { el.replaceChildren(...this._labSummary()); return; }
    if (sel.kind === 'node') el.replaceChildren(...this._nodeInspector(obj));
    else if (sel.kind === 'link') el.replaceChildren(...this._linkInspector(obj));
    else if (sel.kind === 'net') el.replaceChildren(...this._netInspector(obj));
    else if (sel.kind === 'text') el.replaceChildren(h('div', { class: 'panel-head' }, h('h2', {}, 'Text')),
      h('div', { class: 'insp-body' }, h('p', {}, obj.text),
        h('div', { class: 'btn-row' },
          h('button', { class: 'btn ghost sm', onclick: () => this.editText(obj) }, 'Edit'),
          h('button', { class: 'btn danger sm', onclick: () => this.deleteText(obj) }, 'Delete'))));
  }

  _labSummary() {
    const m = this.model;
    const nodes = [...m.nodes.values()];
    const counts = { running: 0, stopped: 0, starting: 0 };
    for (const n of nodes) counts[statusOf(n.status).key]++;
    const info = m.info || {};
    return [
      h('div', { class: 'panel-head' }, h('h2', {}, info.name || 'Lab')),
      h('div', { class: 'insp-body' },
        info.description ? h('p', { class: 'muted' }, info.description) : null,
        h('div', { class: 'stat-row' },
          h('div', { class: 'stat' }, h('b', {}, String(nodes.length)), h('span', {}, 'nodes')),
          h('div', { class: 'stat ok' }, h('b', {}, String(counts.running)), h('span', {}, 'running')),
          h('div', { class: 'stat' }, h('b', {}, String(m.links.length)), h('span', {}, 'links'))),
        h('h3', {}, 'Nodes'),
        h('ul', { class: 'node-list' }, ...nodes.sort((a, b) => a.name.localeCompare(b.name)).map((n) => h('li', {
          onclick: () => this.canvas.select({ kind: 'node', id: n.id }),
          ondblclick: () => this.openConsole(n),
        }, deviceTile(deviceGlyph(n), 26), h('span', { class: 'nl-name' }, n.name),
          h('span', { class: `state-dot ${statusOf(n.status).key}` }),
          h('span', { class: 'muted' }, statusOf(n.status).label)))),
        h('p', { class: 'muted tip' }, 'Tip: drag devices from the left onto the canvas, double-click a node for its console, right-click anything for actions.')),
    ];
  }

  _nodeInspector(n) {
    const st = statusOf(n.status);
    const stopped = st.key === 'stopped';
    const kv = (k, v) => (v === undefined || v === '' || v === null) ? null : h('div', { class: 'kv' }, h('span', {}, k), h('b', {}, String(v)));
    const links = this.model.links.filter((l) => l.a.node === n || (l.b && l.b.node === n));
    return [
      h('div', { class: 'panel-head' },
        deviceTile(deviceGlyph(n), 40),
        h('div', {}, h('h2', {}, n.name), h('span', { class: `pill ${st.key}` }, st.label))),
      h('div', { class: 'insp-body' },
        h('div', { class: 'btn-row' },
          stopped
            ? h('button', { class: 'btn primary sm', onclick: () => this.nodeAction(n, 'start') }, icon('play', { size: 14 }), 'Start')
            : h('button', { class: 'btn ghost sm', onclick: () => this.nodeAction(n, 'stop') }, icon('stop', { size: 14 }), 'Stop'),
          h('button', { class: 'btn ghost sm', disabled: stopped || undefined, onclick: () => this.openConsole(n) }, icon('terminal', { size: 14 }), 'Console'),
          h('button', { class: 'btn ghost sm', disabled: stopped || undefined, title: 'Open the console in its own window', onclick: () => this.popOutConsole(n) }, '↗ Pop out'),
          h('button', { class: 'btn ghost sm', disabled: stopped || undefined, title: 'Save the running config as the startup config', onclick: () => this.nodeAction(n, 'export') }, icon('save', { size: 14 }), 'Save config')),
        h('div', { class: 'btn-row' },
          h('button', { class: 'btn ghost sm', onclick: () => this.editNode(n) }, icon('edit', { size: 14 }), 'Edit'),
          h('button', { class: 'btn ghost sm', disabled: !stopped || undefined, title: stopped ? 'Reset to startup config' : 'Stop the node first', onclick: () => this.nodeAction(n, 'wipe') }, icon('wipe', { size: 14 }), 'Wipe'),
          h('button', { class: 'btn danger sm', disabled: !stopped || undefined, title: stopped ? 'Delete node' : 'Stop the node first', onclick: () => this.deleteNode(n) }, icon('trash', { size: 14 }), 'Delete')),
        h('h3', {}, 'Hardware'),
        kv('Template', n.template), kv('Image', n.image), kv('RAM', n.raw.ram ? n.raw.ram + ' MB' : ''),
        kv('vCPUs', n.raw.cpu), kv('Console', n.raw.console || 'telnet'), kv('Console port', n.port),
        h('h3', {}, `Interfaces (${n.ifaces.length})`),
        h('ul', { class: 'iface-list' }, ...n.ifaces.map((i) => {
          const link = links.find((l) => l.a.iface === i || (l.b && l.b.iface === i));
          const peer = link ? (link.a.iface === i ? (link.b ? `${link.b.node.name} ${link.b.iface.name}` : link.network.name) : `${link.a.node.name} ${link.a.iface.name}`) : null;
          return h('li', { class: link ? 'linked' : '' },
            h('b', {}, i.name),
            h('span', { class: 'muted' }, peer ? '→ ' + peer : 'free'),
            link ? h('span', { class: 'iface-tools' },
              h('button', { class: 'icon-btn', title: 'Select link', onclick: () => this.canvas.select({ kind: 'link', id: link.id }) }, icon('connect', { size: 14 })),
              h('button', { class: 'icon-btn', title: 'Capture packets', onclick: () => this.capture(n, i) }, icon('capture', { size: 14 }))) : null);
        }))),
    ];
  }

  _linkInspector(link) {
    const a = link.a, b = link.b;
    const q = Object.assign({}, a.iface.quality || {});
    const down = a.iface.suspend || (b && b.iface.suspend);
    const inputs = {};
    const form = h('form', { class: 'quality-form', onsubmit: (e) => {
      e.preventDefault();
      const v = {};
      for (const [k] of QUALITY_FIELDS) v[k] = inputs[k].value.trim();
      this.applyQuality(link, v);
    } });
    for (const [k, label, min, max, step] of QUALITY_FIELDS) {
      inputs[k] = h('input', { type: 'number', min, max, step, value: q[k] && Number(q[k]) !== 0 ? q[k] : '', placeholder: '0' });
      form.append(h('label', { class: 'field inline' }, h('span', {}, label), inputs[k]));
    }
    form.append(h('div', { class: 'btn-row' },
      h('button', { class: 'btn primary sm', type: 'submit' }, 'Apply'),
      h('button', { class: 'btn ghost sm', type: 'button', onclick: () => { for (const k of Object.keys(inputs)) inputs[k].value = ''; this.applyQuality(link, {}); } }, 'Clear')));
    const end = (e) => h('div', { class: 'link-end' },
      deviceTile(deviceGlyph(e.node), 32),
      h('div', {}, h('b', {}, e.node.name), h('span', { class: 'muted' }, e.iface.name)),
      h('button', { class: 'icon-btn', title: `Capture on ${e.node.name} ${e.iface.name}`, onclick: () => this.capture(e.node, e.iface) }, icon('capture', { size: 15 })));
    return [
      h('div', { class: 'panel-head' }, h('div', {}, h('h2', {}, 'Link'),
        h('span', { class: `pill ${down ? 'stopped' : 'running'}` }, down ? 'Down' : 'Up'),
        hasQuality(q) ? h('span', { class: 'pill warn' }, 'Conditioned') : null)),
      h('div', { class: 'insp-body' },
        end(a),
        b ? end(b) : h('div', { class: 'link-end' },
          h('span', { class: 'dev-tile cat-net', style: { width: '32px', height: '32px' } }, icon(link.network.type === 'bridge' ? 'bridge' : 'cloud', { size: 19 })),
          h('div', {}, h('b', {}, link.network.name), h('span', { class: 'muted' }, 'network'))),
        h('div', { class: 'btn-row' },
          link.kind !== 'serial' && api.suspendAvailable ? h('button', { class: 'btn ghost sm', onclick: () => this.setLinkState(link, !!down) }, icon(down ? 'linkup' : 'linkdown', { size: 14 }), down ? 'Bring up' : 'Bring down') : null,
          h('button', { class: 'btn danger sm', onclick: () => this.deleteLink(link) }, icon('trash', { size: 14 }), 'Delete link')),
        link.kind !== 'serial' && api.qualityAvailable ? [h('h3', {}, 'Link conditioning'),
          h('p', { class: 'muted small' }, 'Applied in both directions. Leave a field empty for none.'), form] : null),
    ];
  }

  _netInspector(net) {
    const ends = this.model.links.filter((l) => l.network === net);
    return [
      h('div', { class: 'panel-head' },
        h('span', { class: 'dev-tile cat-net', style: { width: '40px', height: '40px' } }, icon(net.type === 'bridge' ? 'bridge' : 'cloud', { size: 24 })),
        h('div', {}, h('h2', {}, net.name), h('span', { class: 'pill' }, net.type))),
      h('div', { class: 'insp-body' },
        h('h3', {}, `Connected (${ends.length})`),
        h('ul', { class: 'iface-list' }, ...ends.map((l) => h('li', {}, h('b', {}, l.a.node.name), h('span', { class: 'muted' }, l.a.iface.name)))),
        h('div', { class: 'btn-row' },
          h('button', { class: 'btn danger sm', onclick: async () => {
            if (!this._editable()) return;
            if (!(await confirmDialog('Delete network?', `${net.name} and all its links are removed.`, 'Delete'))) return;
            if (await this._safe(() => api.deleteNetwork(net.id), 'Network deleted') !== undefined) { this.canvas.select(null); this.reload(); }
          } }, 'Delete network'))),
    ];
  }

  // ---------- context menu ----------
  _menu(x, y, items, onDismiss) {
    this._closeMenu();
    const menu = h('div', { class: 'ctx-menu', role: 'menu' });
    for (const it of items.filter(Boolean)) {
      if (it.header) { menu.append(h('div', { class: 'ctx-head' }, it.header)); continue; }
      if (it.sep) { menu.append(h('div', { class: 'ctx-sep' })); continue; }
      menu.append(h('button', { class: `ctx-item ${it.danger ? 'danger' : ''}`, role: 'menuitem', disabled: it.disabled || undefined,
        onclick: () => { this._dismiss = null; this._closeMenu(); it.fn(); } }, it.label));
    }
    document.body.append(menu);
    const r = menu.getBoundingClientRect();
    menu.style.left = Math.min(x, window.innerWidth - r.width - 8) + 'px';
    menu.style.top = Math.min(y, window.innerHeight - r.height - 8) + 'px';
    this._menuEl = menu;
    this._dismiss = onDismiss || null;
    setTimeout(() => {
      this._outside = (e) => { if (!menu.contains(e.target)) this._closeMenu(); };
      document.addEventListener('pointerdown', this._outside);
    }, 0);
  }

  _closeMenu() {
    if (this._menuEl) { this._menuEl.remove(); this._menuEl = null; }
    if (this._outside) { document.removeEventListener('pointerdown', this._outside); this._outside = null; }
    if (this._dismiss) { const d = this._dismiss; this._dismiss = null; d(); }
  }

  _contextMenu(target, e) {
    if (!target) {
      const w = this.canvas.toWorld(e.clientX, e.clientY);
      this._menu(e.clientX, e.clientY, [
        { label: 'Add device here…', fn: () => this.openAddMenu(null, { x: Math.round(w.x - 26), y: Math.round(w.y - 26), clientX: e.clientX, clientY: e.clientY }) },
        { sep: true },
        { label: 'Start all nodes', fn: () => this.startAll() },
        { label: 'Stop all nodes', fn: () => this.stopAll() },
        { sep: true },
        { label: 'Add text here', fn: () => this.addText() },
        { label: 'Fit to view', fn: () => this.canvas.fit() },
      ]);
      return;
    }
    const tKey = target.kind === 'node' ? `node:${target.node.id}` : target.kind === 'net' ? `net:${target.net.id}` : target.kind === 'text' ? `text:${target.text.id}` : '';
    if (this.canvas.multi.size > 1 && this.canvas.multi.has(tKey)) {
      const nodes = this._selectedNodes();
      this._menu(e.clientX, e.clientY, [
        { header: `${this.canvas.multi.size} selected` },
        nodes.length ? { label: '▶ Start selected', fn: () => this.startNodes(nodes) } : null,
        nodes.length ? { label: '■ Stop selected', fn: () => this.stopNodes(nodes) } : null,
        nodes.length ? { label: 'Open consoles', fn: () => nodes.filter((n) => statusOf(n.status).key !== 'stopped').forEach((n) => this.openConsole(n)) } : null,
        { sep: true },
        { label: 'Delete selected', danger: true, fn: () => this.deleteSelection() },
      ]);
      return;
    }
    if (target.kind === 'node') {
      const n = target.node, stopped = statusOf(n.status).key === 'stopped';
      this._menu(e.clientX, e.clientY, [
        { header: n.name },
        stopped ? { label: '▶ Start', fn: () => this.nodeAction(n, 'start') } : { label: '■ Stop', fn: () => this.nodeAction(n, 'stop') },
        { label: 'Open console', disabled: stopped, fn: () => this.openConsole(n) },
        { label: 'Pop out console', disabled: stopped, fn: () => this.popOutConsole(n) },
        { label: 'Save config', disabled: stopped, fn: () => this.nodeAction(n, 'export') },
        { sep: true },
        { label: 'Connect from here…', fn: () => { this.toggleConnect(); if (this.canvas.connect) this.canvas._connectClick(n, e); } },
        { label: 'Edit…', fn: () => this.editNode(n) },
        { label: 'Wipe', disabled: !stopped, fn: () => this.nodeAction(n, 'wipe') },
        { label: 'Delete', danger: true, disabled: !stopped, fn: () => this.deleteNode(n) },
      ]);
    } else if (target.kind === 'link') {
      const l = target.link;
      const down = l.a.iface.suspend || (l.b && l.b.iface.suspend);
      this._menu(e.clientX, e.clientY, [
        { header: 'Link' },
        api.suspendAvailable ? { label: down ? 'Bring up' : 'Bring down', fn: () => this.setLinkState(l, !!down) } : null,
        { label: `Capture on ${l.a.node.name} ${l.a.iface.name}`, fn: () => this.capture(l.a.node, l.a.iface) },
        { label: 'Delete link', danger: true, fn: () => this.deleteLink(l) },
      ]);
    } else if (target.kind === 'text') {
      this._menu(e.clientX, e.clientY, [
        { label: 'Edit text', fn: () => this.editText(target.text) },
        { label: 'Delete', danger: true, fn: () => this.deleteText(target.text) },
      ]);
    }
  }

  // ---------- side panels ----------
  togglePanel(which) {
    const key = `studio-hide-${which}`;
    const hidden = localStorage.getItem(key) !== '1';
    localStorage.setItem(key, hidden ? '1' : '0');
    this._applyPanels();
  }

  _applyPanels() {
    if (!this.wbEl) return;
    const hidePal = localStorage.getItem('studio-hide-palette') === '1';
    const hideIns = localStorage.getItem('studio-hide-inspector') === '1';
    this.wbEl.classList.toggle('no-palette', hidePal);
    this.wbEl.classList.toggle('no-inspector', hideIns);
    if (this.paletteBtn) { this.paletteBtn.classList.toggle('off', hidePal); this.paletteBtn.setAttribute('aria-pressed', String(!hidePal)); }
    if (this.inspectorBtn) { this.inspectorBtn.classList.toggle('off', hideIns); this.inspectorBtn.setAttribute('aria-pressed', String(!hideIns)); }
  }

  // ---------- packet flow ----------
  toggleFlow() {
    if (this.flow) {
      this.flow.destroy();
      this.flow = null;
    } else {
      this.flow = new TrafficFlow(this.canvas, this.canvasWrap, {
        getModel: () => this.model,
        onClose: () => this.toggleFlow(),
      });
      this.flow.setSelected(this.canvas.selected);
    }
    this.flowBtn.classList.toggle('on', !!this.flow);
  }

  _onKey(e) {
    if (e.target.closest && e.target.closest('input,select,textarea,.xterm,.modal')) return;
    if (e.key === 'Escape') {
      if (this.canvas.connect) this.toggleConnect();
      else if (!this._menuEl && (this.canvas.multi.size || this.canvas.selected)) this.canvas.select(null);
      this._closeMenu();
    }
    else if ((e.key === 'a' || e.key === 'A') && (e.metaKey || e.ctrlKey)) { e.preventDefault(); this.canvas.selectAll(); }
    else if ((e.key === 'l' || e.key === 'L') && !e.metaKey && !e.ctrlKey) this.toggleLock();
    else if (e.key === 'c' || e.key === 'C') this.toggleConnect();
    else if ((e.key === 'a' || e.key === 'A') && !e.metaKey && !e.ctrlKey) { e.preventDefault(); this.openAddMenu(this.addBtn); }
    else if (e.key === 'f' || e.key === 'F') this.canvas.fit();
    else if ((e.key === 'p' || e.key === 'P') && !e.metaKey && !e.ctrlKey && api.linkwatchAvailable) this.toggleFlow();
    else if (e.key === '[' && !e.metaKey && !e.ctrlKey) this.togglePanel('palette');
    else if (e.key === ']' && !e.metaKey && !e.ctrlKey) this.togglePanel('inspector');
    else if (e.key === 'Delete' || e.key === 'Backspace') {
      if (this.canvas.multi.size > 1) { this.deleteSelection(); return; }
      const sel = this.canvas.selected, obj = this._find(sel);
      if (!obj) return;
      if (sel.kind === 'link') this.deleteLink(obj);
      else if (sel.kind === 'node' && statusOf(obj.status).key === 'stopped') this.deleteNode(obj);
      else if (sel.kind === 'text') this.deleteText(obj);
    }
  }
}
