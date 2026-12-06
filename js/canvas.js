// SVG topology canvas: pan, zoom, drag nodes, select, connect, annotations.
import { s } from './ui.js';
import { statusOf, hasQuality } from './model.js';
import { iconGroup, deviceGlyph, categoryOfGlyph, artImage } from './icons.js';

const NODE = 52; // icon box size in canvas units

export class Canvas {
  constructor(container, handlers) {
    this.h = handlers; // { onSelect, onMove, onNetMove, onTextMove, onOpen, onContext, onConnectPick, onDropTemplate, onBackground }
    this.model = null;
    this.selected = null; // {kind:'node'|'link'|'net'|'text', id}: the last one clicked
    this.multi = new Map(); // 'kind:id' -> {kind,id}: every selected node, network and text
    this.locked = false; // no dragging while the topology is locked
    this.view = { x: 0, y: 0, k: 1 };
    this.connect = null; // { stage:'from'|'to', from:{node,iface} }
    this.labels = true;

    this.svg = s('svg', { class: 'canvas', tabindex: '0', 'aria-label': 'Lab topology' });
    const defs = s('defs', {},
      s('pattern', { id: 'grid-sm', width: 20, height: 20, patternUnits: 'userSpaceOnUse' },
        s('path', { d: 'M 20 0 L 0 0 0 20', class: 'grid-line' })),
      s('pattern', { id: 'grid', width: 100, height: 100, patternUnits: 'userSpaceOnUse' },
        s('rect', { width: 100, height: 100, fill: 'url(#grid-sm)' }),
        s('path', { d: 'M 100 0 L 0 0 0 100', class: 'grid-line major' })));
    this.bg = s('rect', { class: 'canvas-bg', x: -50000, y: -50000, width: 100000, height: 100000, fill: 'url(#grid)' });
    this.world = s('g', { class: 'world' });
    this.linkLayer = s('g', { class: 'links' });
    this.netLayer = s('g', { class: 'nets' });
    this.nodeLayer = s('g', { class: 'nodes' });
    this.textLayer = s('g', { class: 'texts' });
    this.ghost = s('line', { class: 'ghost-link', x1: 0, y1: 0, x2: 0, y2: 0, visibility: 'hidden' });
    this.band = s('rect', { class: 'select-band', visibility: 'hidden' });
    this.world.append(this.bg, this.textLayer, this.linkLayer, this.netLayer, this.nodeLayer, this.ghost, this.band);
    this.svg.append(defs, this.world);
    container.append(this.svg);

    this._bindPanZoom();
    this._bindDrop();
  }

  // ---------- coordinates ----------
  toWorld(clientX, clientY) {
    const r = this.svg.getBoundingClientRect();
    return { x: (clientX - r.left - this.view.x) / this.view.k, y: (clientY - r.top - this.view.y) / this.view.k };
  }
  _applyView() {
    this.world.setAttribute('transform', `translate(${this.view.x},${this.view.y}) scale(${this.view.k})`);
  }
  zoomBy(f, cx, cy) {
    const r = this.svg.getBoundingClientRect();
    if (cx === undefined) { cx = r.width / 2; cy = r.height / 2; }
    const k = Math.min(3, Math.max(0.2, this.view.k * f));
    this.view.x = cx - (cx - this.view.x) * (k / this.view.k);
    this.view.y = cy - (cy - this.view.y) * (k / this.view.k);
    this.view.k = k;
    this._applyView();
  }
  fit() {
    if (!this.model) return;
    const pts = [];
    for (const n of this.model.nodes.values()) pts.push([n.left, n.top], [n.left + NODE, n.top + NODE + 20]);
    for (const n of this.model.networks.values()) if (n.visible) pts.push([n.left, n.top], [n.left + NODE, n.top + NODE]);
    const r = this.svg.getBoundingClientRect();
    if (!pts.length || !r.width) { this.view = { x: 40, y: 40, k: 1 }; this._applyView(); return; }
    const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
    const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
    const pad = 80;
    const k = Math.min(1.6, Math.max(0.25, Math.min((r.width - pad * 2) / Math.max(1, maxX - minX), (r.height - pad * 2) / Math.max(1, maxY - minY))));
    this.view.k = k;
    this.view.x = (r.width - (maxX - minX) * k) / 2 - minX * k;
    this.view.y = (r.height - (maxY - minY) * k) / 2 - minY * k;
    this._applyView();
  }

  _bindPanZoom() {
    let pan = null;
    let band = null; // Shift-drag on the background: box selection
    this.svg.addEventListener('wheel', (e) => {
      e.preventDefault();
      const r = this.svg.getBoundingClientRect();
      if (e.ctrlKey || e.metaKey || Math.abs(e.deltaY) > Math.abs(e.deltaX) * 2 && !e.shiftKey && e.deltaMode === 0 && Math.abs(e.deltaY) >= 40) {
        this.zoomBy(Math.exp(-e.deltaY * 0.0015), e.clientX - r.left, e.clientY - r.top);
      } else {
        this.view.x -= e.deltaX; this.view.y -= e.deltaY; this._applyView();
      }
    }, { passive: false });
    this.svg.addEventListener('pointerdown', (e) => {
      if (e.target !== this.bg || e.button !== 0) return;
      if (e.shiftKey && !this.connect) {
        const p = this.toWorld(e.clientX, e.clientY);
        band = { x: p.x, y: p.y, base: e.metaKey || e.ctrlKey || e.shiftKey ? new Map(this.multi) : new Map() };
        this.svg.setPointerCapture(e.pointerId);
        return;
      }
      pan = { x: e.clientX, y: e.clientY, vx: this.view.x, vy: this.view.y, moved: false };
      this.svg.setPointerCapture(e.pointerId);
      this.svg.classList.add('panning');
    });
    this.svg.addEventListener('pointermove', (e) => {
      if (this.connect && this.connect.stage === 'to') this._moveGhost(e);
      if (band) { this._moveBand(band, this.toWorld(e.clientX, e.clientY)); return; }
      if (!pan) return;
      const dx = e.clientX - pan.x, dy = e.clientY - pan.y;
      if (Math.abs(dx) + Math.abs(dy) > 3) pan.moved = true;
      this.view.x = pan.vx + dx; this.view.y = pan.vy + dy; this._applyView();
    });
    this.svg.addEventListener('pointerup', (e) => {
      if (band) {
        const b = band; band = null;
        this.band.setAttribute('visibility', 'hidden');
        if (!b.moved) { this.select(null); return; }
        this._commitMulti(b.hits);
        return;
      }
      if (!pan) return;
      this.svg.classList.remove('panning');
      if (!pan.moved) { this.select(null); this.h.onBackground && this.h.onBackground(this.toWorld(e.clientX, e.clientY)); }
      pan = null;
    });
    this.svg.addEventListener('contextmenu', (e) => {
      if (e.target === this.bg) { e.preventDefault(); this.h.onContext && this.h.onContext(null, e); }
    });
  }

  _bindDrop() {
    this.svg.addEventListener('dragover', (e) => {
      if (e.dataTransfer.types.includes('application/x-pnet-template')) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; }
    });
    this.svg.addEventListener('drop', (e) => {
      const t = e.dataTransfer.getData('application/x-pnet-template');
      if (!t) return;
      e.preventDefault();
      const p = this.toWorld(e.clientX, e.clientY);
      this.h.onDropTemplate && this.h.onDropTemplate(t, Math.round(p.x - NODE / 2), Math.round(p.y - NODE / 2));
    });
  }

  // ---------- rendering ----------
  setModel(model, { keepView = true } = {}) {
    const first = !this.model;
    this.model = model;
    for (const [k, m] of this.multi) if (!this._modelHas(m)) this.multi.delete(k);
    this.render();
    if (first || !keepView) requestAnimationFrame(() => this.fit());
  }

  _modelHas(m) {
    const md = this.model;
    return m.kind === 'node' ? md.nodes.has(Number(m.id)) : m.kind === 'net' ? md.networks.has(Number(m.id))
      : (md.texts || []).some((t) => t.id === Number(m.id));
  }

  center(obj) { return { x: obj.left + NODE / 2, y: obj.top + NODE / 2 }; }

  render() {
    const m = this.model;
    if (!m) return;
    this.linkLayer.replaceChildren();
    this.netLayer.replaceChildren();
    this.nodeLayer.replaceChildren();
    this.textLayer.replaceChildren();

    for (const t of m.texts || []) this.textLayer.append(this._textEl(t));
    for (const link of m.links) this.linkLayer.append(this._linkEl(link));
    for (const net of m.networks.values()) if (net.visible) this.netLayer.append(this._netEl(net));
    for (const node of m.nodes.values()) this.nodeLayer.append(this._nodeEl(node));
    this._markSelected();
  }

  _linkEnds(link) {
    const a = this.center(link.a.node);
    const b = link.b ? this.center(link.b.node) : this.center(link.network);
    return { a, b };
  }

  _linkEl(link) {
    const { a, b } = this._linkEnds(link);
    const q = hasQuality(link.a.iface.quality) || (link.b && hasQuality(link.b.iface.quality));
    const down = link.a.iface.suspend || (link.b && link.b.iface.suspend);
    const g = s('g', { class: `link kind-${link.kind} ${q ? 'impaired' : ''} ${down ? 'down' : ''}`, 'data-id': link.id });
    g.append(
      s('line', { class: 'hit', x1: a.x, y1: a.y, x2: b.x, y2: b.y }),
      s('line', { class: 'wire', x1: a.x, y1: a.y, x2: b.x, y2: b.y }));
    if (this.labels) {
      const lab = (p, other, text) => {
        const dx = other.x - p.x, dy = other.y - p.y, len = Math.hypot(dx, dy) || 1;
        const off = Math.max(Math.min(len / 2 - 6, NODE / 2 + 20), len * 0.25);
        const x = p.x + (dx / len) * off, y = p.y + (dy / len) * off;
        return s('g', { class: 'if-label', transform: `translate(${x},${y})` },
          s('rect', { x: -(text.length * 3.3 + 5), y: -8, width: text.length * 6.6 + 10, height: 16, rx: 8 }),
          s('text', { 'text-anchor': 'middle', y: 4 }, text));
      };
      g.append(lab(a, b, link.a.iface.name || String(link.a.iface.id)));
      if (link.b) g.append(lab(b, a, link.b.iface.name || String(link.b.iface.id)));
    }
    if (q) {
      const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
      g.append(s('g', { class: 'q-badge', transform: `translate(${mx},${my})` },
        s('circle', { r: 9 }), s('text', { 'text-anchor': 'middle', y: 4 }, '~')));
    }
    g.addEventListener('pointerdown', (e) => { if (e.button === 0) { e.stopPropagation(); this.select({ kind: 'link', id: link.id }, e); } });
    g.addEventListener('contextmenu', (e) => { e.preventDefault(); this.select({ kind: 'link', id: link.id }); this.h.onContext && this.h.onContext({ kind: 'link', link }, e); });
    return g;
  }

  _nodeEl(node) {
    const st = statusOf(node.status);
    const glyph = deviceGlyph(node);
    const cat = categoryOfGlyph(glyph);
    const art = artImage(glyph, 0, 0, NODE);
    const g = s('g', { class: `node ${st.key} cat-${cat}${art ? ' has-art' : ''}`, 'data-id': node.id, transform: `translate(${node.left},${node.top})` });
    g.append(
      s('rect', { class: 'node-halo', x: -6, y: -6, width: NODE + 12, height: NODE + 12, rx: 16 }),
      s('rect', { class: 'node-box', x: 0, y: 0, width: NODE, height: NODE, rx: 13 }),
      art || iconGroup(glyph, 11, 11, NODE - 22));
    g.append(
      s('circle', { class: 'node-status', cx: NODE - 2, cy: 2, r: 6 }),
      s('text', { class: 'node-name', x: NODE / 2, y: NODE + 16, 'text-anchor': 'middle' }, node.name));
    this._draggable(g, node, 'node');
    g.addEventListener('dblclick', (e) => { e.stopPropagation(); this.h.onOpen && this.h.onOpen(node); });
    g.addEventListener('contextmenu', (e) => { e.preventDefault(); this._ctxSelect('node', node.id); this.h.onContext && this.h.onContext({ kind: 'node', node }, e); });
    return g;
  }

  _netEl(net) {
    const isBridge = net.type === 'bridge' || net.type === 'ovs';
    const art = isBridge ? null : artImage('cloud', 0, 0, NODE);
    const g = s('g', { class: `net${art ? ' has-art' : ''}`, 'data-id': net.id, transform: `translate(${net.left},${net.top})` });
    g.append(
      s('rect', { class: 'node-halo', x: -6, y: -6, width: NODE + 12, height: NODE + 12, rx: 26 }),
      s('circle', { class: 'net-box', cx: NODE / 2, cy: NODE / 2, r: NODE / 2 }),
      art || iconGroup(isBridge ? 'bridge' : 'cloud', 10, 10, NODE - 20),
      s('text', { class: 'node-name', x: NODE / 2, y: NODE + 16, 'text-anchor': 'middle' }, net.name));
    g.append(s('title', {}, `${net.name} (${net.type})`));
    this._draggable(g, net, 'net');
    g.addEventListener('contextmenu', (e) => { e.preventDefault(); this._ctxSelect('net', net.id); this.h.onContext && this.h.onContext({ kind: 'net', net }, e); });
    return g;
  }

  _textEl(t) {
    const g = s('g', { class: 'text-note', 'data-id': t.id, transform: `translate(${t.left},${t.top})` });
    const lines = (t.text || ' ').split(/\n/);
    const w = Math.max(...lines.map((l) => l.length)) * 7.4 + 20;
    g.append(s('rect', { x: 0, y: 0, width: w, height: lines.length * 18 + 12, rx: 6 }));
    lines.forEach((l, i) => g.append(s('text', { x: 10, y: 21 + i * 18 }, l)));
    this._draggable(g, t, 'text');
    g.addEventListener('contextmenu', (e) => { e.preventDefault(); this._ctxSelect('text', t.id); this.h.onContext && this.h.onContext({ kind: 'text', text: t }, e); });
    return g;
  }

  _draggable(g, obj, kind) {
    let drag = null;
    g.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      e.stopPropagation();
      if (this.connect && kind === 'node') { this._connectClick(obj, e); return; }
      if (this.connect && kind === 'net') { this._connectNet(obj); return; }
      const key = `${kind}:${obj.id}`;
      const additive = e.shiftKey || e.metaKey || e.ctrlKey;
      // Pressing on a member of a group keeps the group, so it can be dragged
      // together; a click without moving narrows it to this one on release.
      const inGroup = this.multi.size > 1 && this.multi.has(key);
      if (additive || !inGroup) this.select({ kind, id: obj.id }, e);
      if (additive && !this.multi.has(key)) return; // just toggled out
      if (this.locked) return;
      const p = this.toWorld(e.clientX, e.clientY);
      const group = [...this.multi.values()].map((m) => this._objOf(m)).filter(Boolean);
      if (!group.some((x) => x.obj === obj)) group.push({ kind, obj, el: g });
      drag = { px: p.x, py: p.y, sx: obj.left, sy: obj.top, moved: false, inGroup: inGroup && !additive,
        group: group.map((x) => ({ ...x, sx: x.obj.left, sy: x.obj.top })) };
      g.setPointerCapture(e.pointerId);
    });
    g.addEventListener('pointermove', (e) => {
      if (!drag) return;
      const p = this.toWorld(e.clientX, e.clientY);
      // Snap the dragged item; the rest of the group keeps its offsets.
      let nx = drag.sx + p.x - drag.px, ny = drag.sy + p.y - drag.py;
      if (!e.altKey) { nx = Math.round(nx / 10) * 10; ny = Math.round(ny / 10) * 10; }
      const dx = nx - drag.sx, dy = ny - drag.sy;
      if (!drag.moved && !dx && !dy) return;
      drag.moved = true;
      for (const m of drag.group) {
        m.obj.left = m.sx + dx; m.obj.top = m.sy + dy;
        m.el.setAttribute('transform', `translate(${m.obj.left},${m.obj.top})`);
      }
      this._updateLinksFor();
    });
    g.addEventListener('pointerup', (e) => {
      if (!drag) return;
      const d = drag;
      drag = null;
      if (!d.moved) {
        if (d.inGroup) this.select({ kind, id: obj.id }, e);
        return;
      }
      for (const m of d.group) {
        if (m.kind === 'node') this.h.onMove && this.h.onMove(m.obj);
        else if (m.kind === 'net') this.h.onNetMove && this.h.onNetMove(m.obj);
        else if (m.kind === 'text') this.h.onTextMove && this.h.onTextMove(m.obj);
      }
    });
  }

  _objOf(m) {
    const md = this.model;
    if (!md) return null;
    const obj = m.kind === 'node' ? md.nodes.get(Number(m.id)) : m.kind === 'net' ? md.networks.get(Number(m.id))
      : m.kind === 'text' ? (md.texts || []).find((t) => t.id === Number(m.id)) : null;
    const layer = { node: this.nodeLayer, net: this.netLayer, text: this.textLayer }[m.kind];
    const el = layer && layer.querySelector(`[data-id="${CSS.escape(String(m.id))}"]`);
    return obj && el ? { kind: m.kind, obj, el } : null;
  }

  _moveBand(b, p) {
    const x = Math.min(b.x, p.x), y = Math.min(b.y, p.y), w = Math.abs(p.x - b.x), h = Math.abs(p.y - b.y);
    if (w + h > 4) b.moved = true;
    Object.entries({ x, y, width: w, height: h }).forEach(([k, v]) => this.band.setAttribute(k, v));
    this.band.setAttribute('visibility', 'visible');
    const hits = new Map(b.base);
    const inBox = (o, ow, oh) => o.left < x + w && o.left + ow > x && o.top < y + h && o.top + oh > y;
    for (const n of this.model.nodes.values()) if (inBox(n, NODE, NODE)) hits.set(`node:${n.id}`, { kind: 'node', id: n.id });
    for (const n of this.model.networks.values()) if (n.visible && inBox(n, NODE, NODE)) hits.set(`net:${n.id}`, { kind: 'net', id: n.id });
    for (const t of this.model.texts || []) if (inBox(t, 60, 24)) hits.set(`text:${t.id}`, { kind: 'text', id: t.id });
    b.hits = hits;
    this.multi = hits;
    this._markSelected();
  }

  _commitMulti(map) {
    this.multi = map || new Map();
    const last = [...this.multi.values()].pop() || null;
    this.selected = last;
    this._markSelected();
    this.h.onSelect && this.h.onSelect(this.selected, null);
  }

  selectAll() {
    const m = new Map();
    for (const n of this.model.nodes.values()) m.set(`node:${n.id}`, { kind: 'node', id: n.id });
    for (const n of this.model.networks.values()) if (n.visible) m.set(`net:${n.id}`, { kind: 'net', id: n.id });
    for (const t of this.model.texts || []) m.set(`text:${t.id}`, { kind: 'text', id: t.id });
    this._commitMulti(m);
  }

  // Selected nodes, networks and texts as model objects: [{kind, obj}].
  selection() {
    return [...this.multi.values()].map((m) => this._objOf(m)).filter(Boolean).map(({ kind, obj }) => ({ kind, obj }));
  }

  // Right-click keeps a group selected when it lands on one of its members.
  _ctxSelect(kind, id) {
    if (this.multi.size > 1 && this.multi.has(`${kind}:${id}`)) return;
    this.select({ kind, id });
  }

  setLocked(on) {
    this.locked = !!on;
    this.svg.classList.toggle('locked', this.locked);
  }

  _updateLinksFor() {
    // Cheap enough for lab-sized topologies: redraw all links.
    this.linkLayer.replaceChildren(...this.model.links.map((l) => this._linkEl(l)));
    this._markSelected();
  }

  // ---------- selection ----------
  select(sel, ev) {
    const groupable = sel && sel.kind !== 'link';
    const key = groupable ? `${sel.kind}:${sel.id}` : null;
    if (groupable && ev && (ev.shiftKey || ev.metaKey || ev.ctrlKey)) {
      // Shift/Cmd-click adds to the selection, or takes it back out.
      const cur = this.selected;
      if (!this.multi.size && cur && cur.kind !== 'link') this.multi.set(`${cur.kind}:${cur.id}`, cur);
      if (this.multi.has(key)) { this.multi.delete(key); sel = [...this.multi.values()].pop() || null; } else this.multi.set(key, sel);
    } else {
      this.multi = groupable ? new Map([[key, sel]]) : new Map();
    }
    this.selected = sel;
    this._markSelected();
    this.h.onSelect && this.h.onSelect(sel, ev);
  }
  _markSelected() {
    for (const el of this.svg.querySelectorAll('.selected')) el.classList.remove('selected');
    for (const m of this.multi.values()) {
      const o = this._objOf(m);
      if (o) o.el.classList.add('selected');
    }
    if (!this.selected) return;
    const layer = { node: this.nodeLayer, link: this.linkLayer, net: this.netLayer, text: this.textLayer }[this.selected.kind];
    const el = layer && layer.querySelector(`[data-id="${CSS.escape(String(this.selected.id))}"]`);
    if (el) el.classList.add('selected');
  }

  // ---------- connect mode ----------
  startConnect() {
    this.connect = { stage: 'from', from: null };
    this.svg.classList.add('connecting');
  }
  cancelConnect() {
    this.connect = null;
    this.svg.classList.remove('connecting');
    this.ghost.setAttribute('visibility', 'hidden');
  }
  async _connectClick(node, e) {
    const c = this.connect;
    if (!c) return;
    const iface = await this.h.onConnectPick(node, e, c.stage);
    if (!iface || !this.connect) return;
    if (c.stage === 'from') {
      c.from = { node, iface };
      c.stage = 'to';
      const p = this.center(node);
      this.ghost.setAttribute('x1', p.x); this.ghost.setAttribute('y1', p.y);
      this.ghost.setAttribute('x2', p.x); this.ghost.setAttribute('y2', p.y);
      this.ghost.setAttribute('visibility', 'visible');
    } else {
      const from = c.from;
      this.cancelConnect();
      this.h.onConnect && this.h.onConnect(from, { node, iface });
    }
  }
  // A network can be either end of a connect; the other end must be a node interface.
  _connectNet(net) {
    const c = this.connect;
    if (!c) return;
    if (c.stage === 'from') {
      c.from = { network: net };
      c.stage = 'to';
      const p = this.center(net);
      this.ghost.setAttribute('x1', p.x); this.ghost.setAttribute('y1', p.y);
      this.ghost.setAttribute('x2', p.x); this.ghost.setAttribute('y2', p.y);
      this.ghost.setAttribute('visibility', 'visible');
      this.h.onConnectNetPicked && this.h.onConnectNetPicked(net);
    } else if (c.from && c.from.node) {
      const from = c.from;
      this.cancelConnect();
      this.h.onConnect && this.h.onConnect(from, { network: net });
    }
  }
  _moveGhost(e) {
    const p = this.toWorld(e.clientX, e.clientY);
    this.ghost.setAttribute('x2', p.x); this.ghost.setAttribute('y2', p.y);
  }

  // ---------- live updates ----------
  updateStatus(statusMap) {
    if (!this.model) return false;
    let changed = false;
    for (const [id, code] of Object.entries(statusMap || {})) {
      const n = this.model.nodes.get(Number(id));
      if (n && n.status !== Number(code)) { n.status = Number(code); changed = true; }
    }
    if (changed) {
      for (const g of this.nodeLayer.children) {
        const n = this.model.nodes.get(Number(g.dataset.id));
        if (!n) continue;
        g.setAttribute('class', `node ${statusOf(n.status).key}${g.classList.contains('selected') ? ' selected' : ''}`);
      }
    }
    return changed;
  }

  setLabels(on) { this.labels = on; this.render(); }
}
