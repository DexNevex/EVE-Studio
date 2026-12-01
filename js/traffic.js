// Packet flow: animated, color-coded packets on the topology plus a floating
// protocol window. Data comes from PNET v8's Network Watcher
// (/pnq-linkwatch.php), which counts packets per link, per protocol filter and
// per direction and writes a snapshot about once a second.
import { api } from './api.js';
import { h, s, errorText } from './ui.js';
import { icon } from './icons.js';
import { PduWindow } from './pdu.js';

// Watcher presets we offer, with a color per protocol. "all" is shown as
// "Other": its rate minus the other protocols' rates on the same link.
export const PROTOCOLS = {
  icmp: { label: 'ICMP', color: '#e0479e', about: 'Ping, unreachables, TTL exceeded' },
  arp: { label: 'ARP', color: '#e5a50a', about: 'Address resolution' },
  stp: { label: 'STP', color: '#0ea5e9', about: 'Spanning tree BPDUs' },
  cdp: { label: 'CDP', color: '#22a35a', about: 'Cisco Discovery Protocol' },
  lldp: { label: 'LLDP', color: '#7cb518', about: 'Link Layer Discovery Protocol' },
  dot1q: { label: '802.1Q', color: '#6366f1', about: 'VLAN-tagged frames' },
  ospf: { label: 'OSPF', color: '#f97316', about: 'OSPF hellos and updates' },
  eigrp: { label: 'EIGRP', color: '#8b5cf6', about: 'EIGRP hellos and updates' },
  rip: { label: 'RIP', color: '#b45309', about: 'RIP updates' },
  isis: { label: 'IS-IS', color: '#0d9488', about: 'IS-IS PDUs' },
  bgp: { label: 'BGP', color: '#ef4444', about: 'BGP sessions (TCP 179)' },
  gre: { label: 'GRE', color: '#d946ef', about: 'GRE tunnels' },
  ipsec: { label: 'IPsec', color: '#475569', about: 'ESP / IKE' },
  vxlan: { label: 'VXLAN', color: '#06b6d4', about: 'VXLAN (UDP 4789)' },
  lisp: { label: 'LISP', color: '#a855f7', about: 'LISP control and data' },
  radius: { label: 'RADIUS', color: '#be123c', about: 'RADIUS auth' },
  tacacs: { label: 'TACACS+', color: '#9f1239', about: 'TACACS+ auth' },
  all: { label: 'Other', color: '#94a3b8', about: 'Everything not listed above' },
};
const MAX_FILTERS = 6;
const DEFAULT_SET = ['icmp', 'arp', 'stp', 'cdp', 'ospf', 'all'];
const SPEEDS = { slow: 0.5, normal: 1, fast: 2 };
const MAX_PACKETS = 400;
const NODE_HALF = 26;

function load(key, fallback) {
  try { const v = JSON.parse(localStorage.getItem(key)); return v ?? fallback; } catch { return fallback; }
}
function save(key, v) { try { localStorage.setItem(key, JSON.stringify(v)); } catch { /* storage blocked */ } }
const fmtRate = (pps) => (pps >= 100 ? Math.round(pps) : pps >= 10 ? pps.toFixed(0) : pps > 0 ? pps.toFixed(1) : '0');
// A stop sent when the panel closes must land before the next start, or it
// tears down the watcher that start just armed.
let pendingStop = Promise.resolve();
const WARMUP_MS = 12000; // a fresh watcher has no snapshot yet: "inactive" is expected

const clock = (t) => new Date(t * 1000).toLocaleTimeString([], { hour12: false });

export class TrafficFlow {
  constructor(canvas, wrap, { getModel, onClose }) {
    this.canvas = canvas;
    this.wrap = wrap;
    this.getModel = getModel;
    this.onClose = onClose;
    this.protocols = load('studio-flow-protocols', DEFAULT_SET).filter((p) => PROTOCOLS[p]).slice(0, MAX_FILTERS);
    if (!this.protocols.length) this.protocols = DEFAULT_SET.slice();
    this.hidden = new Set(load('studio-flow-hidden', []));
    this.speed = load('studio-flow-speed', 'normal');
    this.reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    this.state = 'starting'; // starting | live | paused | error
    this.message = '';
    this.rates = new Map(); // canvas link id -> { fwd: {proto: pps}, rev: {...} }
    this.totals = {}; // proto -> pps across the lab
    this.lastSeen = new Map(); // "tap|filter|dir" -> last_ts
    this.events = [];
    this.packets = [];
    this.credit = new Map();
    this.selected = null;
    this.samples = new Map(); // "linkId|side|proto" -> latest decoded packet
    this.pdu = new PduWindow(wrap);
    this.mode = 'all'; // 'all' | 'selected' (not saved: an empty saved selection would show nothing)
    this.focus = new Set(); // link ids shown in 'selected' mode

    this.layer = s('g', { class: 'packets', 'aria-hidden': 'true' });
    canvas.world.insertBefore(this.layer, canvas.netLayer);
    this._buildWindow();

    this._frame = (t) => this._animate(t);
    this._raf = requestAnimationFrame(this._frame);
    this._onVis = () => { if (!document.hidden && this.state === 'live') this._poll(); };
    document.addEventListener('visibilitychange', this._onVis);
    this._start();
  }

  // ---------- watcher control ----------
  async _start() {
    this._setState('starting', 'Starting the watcher…');
    clearInterval(this._timer);
    try {
      await pendingStop;
      if (this.destroyed) return;
      const res = await api.linkwatchStart(this.protocols.map((p) => ({ id: p, preset: p })));
      if (this.destroyed) return;
      this.watchLinks = res.links || [];
      this._startedAt = Date.now();
      this._setState('live', `${res.interfaces || this.watchLinks.length} interfaces watched`);
      this._timer = setInterval(() => this._poll(), 1000);
      this._poll();
    } catch (e) {
      if (this.destroyed) return;
      const body = e.body || {};
      const msg = body.error === 'no_links'
        ? 'No running nodes with connected links. Start some nodes, then press Retry.'
        : errorText(e);
      this._setState('error', msg);
    }
  }

  async _poll() {
    if (this.state !== 'live' || document.hidden || this._polling) return;
    this._polling = true;
    try {
      const res = await api.linkwatchPoll();
      if (this.destroyed || this.state !== 'live') return;
      if (!res.active) {
        // Just armed: the watcher hasn't written its first snapshot. Keep polling.
        if (Date.now() - (this._startedAt || 0) < WARMUP_MS) return;
        // Heartbeat ran out (tab was hidden or paused a long time): re-arm.
        this._start();
        return;
      }
      this._ingest(res);
    } catch (e) {
      if (!this.destroyed) this._setState('error', errorText(e));
    } finally {
      this._polling = false;
    }
  }

  pause() {
    if (this.state === 'live') {
      clearInterval(this._timer);
      this._setState('paused', 'Paused. Packets on screen are frozen.');
    } else if (this.state === 'paused' || this.state === 'error') {
      this._start();
    }
  }

  async destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    clearInterval(this._timer);
    cancelAnimationFrame(this._raf);
    document.removeEventListener('visibilitychange', this._onVis);
    this.layer.remove();
    this.win.remove();
    this.pdu.close();
    this._clearGlow();
    pendingStop = pendingStop.then(() => api.linkwatchStop()).catch(() => { /* best effort */ });
    await pendingStop;
  }

  // ---------- data ----------
  _canvasLinkFor(wl, model) {
    const netId = Number(wl.network_id);
    const srcId = Number(wl.src && wl.src.node_id);
    for (const l of model.links) {
      if (!l.network || l.network.id !== netId) continue;
      if (l.kind === 'p2p') return l;
      if (l.kind === 'net' && l.a.node.id === srcId) return l;
    }
    return null;
  }

  _ingest(res) {
    const model = this.getModel();
    if (!model) return;
    const taps = (res.snapshot && res.snapshot.taps) || {};
    const links = res.links || this.watchLinks || [];
    const rates = new Map();
    const totals = {};
    const now = Date.now() / 1000;
    const fresh = [];

    for (const wl of links) {
      const link = this._canvasLinkFor(wl, model);
      const tap = taps[wl.tap];
      if (!link || !tap) continue;
      // "out" runs src -> dst on the watched tap; flip means the higher-id
      // side is watched, so "out" runs dst -> src.
      let outForward = true;
      if (link.kind === 'p2p') {
        const outFrom = Number(wl.flip ? wl.dst.node_id : wl.src.node_id);
        outForward = outFrom === link.a.node.id;
      }
      const r = rates.get(link.id) || { fwd: {}, rev: {} };
      for (const proto of this.protocols) {
        const f = tap[proto];
        if (!f) continue;
        for (const dir of ['out', 'in']) {
          const d = f[dir];
          if (!d) continue;
          const side = (dir === 'out') === outForward ? 'fwd' : 'rev';
          r[side][proto] = (r[side][proto] || 0) + Number(d.pps || 0);
          if (d.last) {
            const sk = `${link.id}|${side}|${proto}`;
            const prevS = this.samples.get(sk);
            const sts = Number(d.sample_ts || d.last_ts || 0);
            if (!prevS || sts >= prevS.ts) this.samples.set(sk, { ts: sts, summary: String(d.last), sample: d.sample || null });
          }
          const key = `${wl.tap}|${proto}|${dir}`;
          const ts = Number(d.last_ts || 0);
          const prev = this.lastSeen.get(key);
          this.lastSeen.set(key, ts);
          if (ts && d.last && prev !== undefined && ts !== prev && now - ts < 15) {
            fresh.push({ ts, proto, side, link, summary: String(d.last), sample: d.sample || null, key: `${wl.tap}|${dir}` });
          }
        }
      }
      rates.set(link.id, r);
    }

    // "Other" = all traffic minus what the named protocols already account for.
    if (this.protocols.includes('all')) {
      for (const r of rates.values()) {
        for (const side of ['fwd', 'rev']) {
          const named = Object.entries(r[side]).reduce((a, [p, v]) => (p === 'all' ? a : a + v), 0);
          if (r[side].all !== undefined) r[side].all = Math.max(0, r[side].all - named);
        }
      }
    }
    for (const [id, r] of rates) {
      if (!this._visible(id)) continue;
      for (const side of ['fwd', 'rev']) {
        for (const [p, v] of Object.entries(r[side])) totals[p] = (totals[p] || 0) + v;
      }
    }

    // A packet matched by a named filter also shows up under "all": keep the
    // named event and drop the duplicate.
    const named = fresh.filter((e) => e.proto !== 'all');
    for (const e of fresh.sort((a, b) => a.ts - b.ts)) {
      if (e.proto === 'all' && named.some((n) => n.key === e.key && Math.abs(n.ts - e.ts) < 0.5)) continue;
      const [from, to] = this._ends(e.link, e.side);
      this.events.unshift({ ts: e.ts, proto: e.proto, side: e.side, from, to, summary: e.summary, sample: e.sample, linkId: e.link.id });
    }
    for (const ev of this.events.splice(150)) if (ev.el) ev.el.remove();

    this.rates = rates;
    this.totals = totals;
    this._applyGlow();
    this._update();
  }

  // ---------- link selection ----------
  _visible(linkId) {
    return this.mode === 'all' || this.focus.has(linkId);
  }

  _linksOf(sel, model) {
    if (!sel || !model) return [];
    if (sel.kind === 'link') return [sel.id];
    if (sel.kind === 'node') return model.links.filter((l) => l.a.node.id === sel.id || (l.b && l.b.node.id === sel.id)).map((l) => l.id);
    if (sel.kind === 'net') return model.links.filter((l) => l.network && l.network.id === sel.id).map((l) => l.id);
    return [];
  }

  setSelected(sel, ev) {
    this.selected = sel && sel.kind === 'link' ? sel.id : null;
    if (this.mode === 'selected' && sel) {
      const ids = this._linksOf(sel, this.getModel());
      const add = ev && (ev.shiftKey || ev.metaKey || ev.ctrlKey);
      if (add) {
        // Shift-click toggles: a link already in the set comes back out.
        const allIn = ids.length && ids.every((id) => this.focus.has(id));
        for (const id of ids) { if (allIn) this.focus.delete(id); else this.focus.add(id); }
      } else if (ids.length) {
        this.focus = new Set(ids);
      }
      this._focusChanged();
    } else {
      this._update();
    }
  }

  setMode(mode) {
    this.mode = mode;
    if (mode === 'selected' && !this.focus.size) {
      const sel = this.canvas.selected;
      for (const id of this._linksOf(sel, this.getModel())) this.focus.add(id);
    }
    this._focusChanged();
    this._renderAll();
  }

  _focusChanged() {
    for (const pk of this.packets) if (!this._visible(pk.linkId)) pk.el.remove();
    this.packets = this.packets.filter((pk) => this._visible(pk.linkId));
    // Recount totals for the new scope right away instead of waiting a tick.
    const totals = {};
    for (const [id, r] of this.rates) {
      if (!this._visible(id)) continue;
      for (const side of ['fwd', 'rev']) for (const [p, v] of Object.entries(r[side])) totals[p] = (totals[p] || 0) + v;
    }
    this.totals = totals;
    this._applyGlow();
    this._renderScope();
    this._update();
  }

  _ends(link, side) {
    const a = link.a.node.name;
    const b = link.b ? link.b.node.name : (link.network.name || 'network');
    return side === 'fwd' ? [a, b] : [b, a];
  }

  // ---------- link highlight ----------
  _applyGlow() {
    this._clearGlow();
    if (this.mode === 'selected') {
      for (const el of this.canvas.linkLayer.querySelectorAll('.link')) {
        const id = el.getAttribute('data-id');
        el.classList.toggle('flow-dim', !this.focus.has(id));
        el.classList.toggle('flow-focus', this.focus.has(id));
      }
    }
    for (const [id, r] of this.rates) {
      if (!this._visible(id)) continue;
      let best = null; let bestV = 0;
      for (const side of ['fwd', 'rev']) {
        for (const [p, v] of Object.entries(r[side])) {
          if (this.hidden.has(p) || v <= 0) continue;
          if (v > bestV) { best = p; bestV = v; }
        }
      }
      if (!best) continue;
      const el = this.canvas.linkLayer.querySelector(`[data-id="${CSS.escape(id)}"]`);
      if (!el) continue;
      el.classList.add('flowing');
      el.style.setProperty('--flow', PROTOCOLS[best].color);
    }
  }

  _clearGlow() {
    for (const el of this.canvas.linkLayer.querySelectorAll('.flowing, .flow-dim, .flow-focus')) {
      el.classList.remove('flowing', 'flow-dim', 'flow-focus');
      el.style.removeProperty('--flow');
    }
  }

  // ---------- animation ----------
  _animate(t) {
    this._raf = requestAnimationFrame(this._frame);
    const last = this._lastT || t;
    this._lastT = t;
    const dt = Math.min(0.1, (t - last) / 1000);
    if (this.state !== 'live' || this.reduced) return;
    const model = this.getModel();
    if (!model) return;
    const k = SPEEDS[this.speed] || 1;
    const linkById = new Map(model.links.map((l) => [l.id, l]));

    // Spawn: visual rate grows with the log of the real rate so a busy link
    // reads as busy without flooding the canvas.
    for (const [id, r] of this.rates) {
      if (!this._visible(id)) continue;
      for (const side of ['fwd', 'rev']) {
        for (const [p, pps] of Object.entries(r[side])) {
          if (pps <= 0 || this.hidden.has(p)) continue;
          const vis = Math.min(5, 0.5 + Math.log2(1 + pps) * 0.9) * k;
          const ck = `${id}|${side}|${p}`;
          let c = (this.credit.get(ck) ?? Math.random()) + vis * dt;
          while (c >= 1 && this.packets.length < MAX_PACKETS) {
            c -= 1;
            this._spawn(id, side, p);
          }
          this.credit.set(ck, Math.min(c, 1));
        }
      }
    }

    // Move.
    const keep = [];
    for (const pk of this.packets) {
      const link = linkById.get(pk.linkId);
      if (!link) { pk.el.remove(); continue; }
      const { a, b } = this.canvas._linkEnds(link);
      const len = Math.hypot(b.x - a.x, b.y - a.y);
      const travel = Math.max(1, len - 2 * NODE_HALF);
      if (!pk.hover) pk.pos += (110 * k * dt) / travel;
      if (pk.pos >= 1) { pk.el.remove(); continue; }
      const [p0, p1] = pk.side === 'fwd' ? [a, b] : [b, a];
      const u = (NODE_HALF + pk.pos * travel) / (len || 1);
      // Offset each direction to its own lane so both ways stay readable.
      const nx = -(p1.y - p0.y) / (len || 1); const ny = (p1.x - p0.x) / (len || 1);
      const x = p0.x + (p1.x - p0.x) * u + nx * 5;
      const y = p0.y + (p1.y - p0.y) * u + ny * 5;
      const fade = pk.pos < 0.08 ? pk.pos / 0.08 : pk.pos > 0.92 ? (1 - pk.pos) / 0.08 : 1;
      pk.el.setAttribute('transform', `translate(${x.toFixed(1)},${y.toFixed(1)})`);
      pk.el.style.opacity = fade.toFixed(2);
      keep.push(pk);
    }
    this.packets = keep;
  }

  _spawn(linkId, side, proto) {
    const color = PROTOCOLS[proto].color;
    // Envelope-style packet, like a PDU in a network simulator. Hover stops
    // it; click opens its details.
    const el = s('g', { class: 'pkt' },
      s('circle', { r: 11, class: 'pkt-hit' }),
      s('rect', { x: -7, y: -5, width: 14, height: 10, rx: 2, fill: color }),
      s('path', { d: 'M-6 -4 0 1 6 -4', class: 'pkt-flap' }));
    const pk = { el, linkId, side, proto, pos: 0, sample: this.samples.get(`${linkId}|${side}|${proto}`) };
    el.addEventListener('pointerenter', () => { pk.hover = true; });
    el.addEventListener('pointerleave', () => { pk.hover = false; });
    el.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      e.stopPropagation();
      this.openPacket({ linkId, side, proto, ...(pk.sample || this.samples.get(`${linkId}|${side}|${proto}`) || {}) });
    });
    this.layer.append(el);
    this.packets.push(pk);
  }

  // Show the details window for one packet: {linkId, side, proto, ts, summary, sample}.
  openPacket(p) {
    const model = this.getModel();
    const link = model && model.links.find((l) => l.id === p.linkId);
    if (!link) return;
    const ifName = (end) => (end ? String(end.iface.name || end.iface.id) : '');
    const A = { name: link.a.node.name, iface: ifName(link.a) };
    const B = link.b ? { name: link.b.node.name, iface: ifName(link.b) } : { name: link.network.name || 'network', iface: '' };
    const [from, to] = p.side === 'fwd' ? [A, B] : [B, A];
    const meta = PROTOCOLS[p.proto] || PROTOCOLS.all;
    this.pdu.show({ from, to, color: meta.color, label: meta.label, ts: p.ts || Date.now() / 1000,
      summary: p.summary || '', sample: p.sample || null });
    this.canvas.select({ kind: 'link', id: p.linkId });
  }

  // ---------- window ----------
  // The window is built once; each tick only updates text, bar widths and new
  // log rows, so nothing flickers and open dropdowns stay open.
  _buildWindow() {
    const pos = load('studio-flow-pos', null);
    this.statusEl = h('span', { class: 'flow-status' });
    this.pauseBtn = h('button', { class: 'icon-btn', title: 'Pause', onclick: () => this.pause() });
    const head = h('div', { class: 'flow-head' },
      icon('flow', { size: 16 }), h('strong', {}, 'Packet flow'), this.statusEl,
      h('span', { class: 'spacer' }), this.pauseBtn,
      h('button', { class: 'icon-btn', title: 'Turn packet flow off', onclick: () => this.onClose && this.onClose() }, icon('close', { size: 14 })));
    this.msgEl = h('div', { class: 'flow-msg', hidden: true });
    this.protoEl = h('ul', { class: 'flow-protos' });
    this.controlsEl = h('div', { class: 'flow-controls' });
    this.scopeEl = h('div', { class: 'flow-scope' });
    this.linkEl = h('div', { class: 'flow-link', hidden: true });
    this.eventsEl = h('ol', { class: 'flow-events' });
    this.eventsEmpty = h('p', { class: 'muted small pad-x' });
    this.bodyEl = h('div', { class: 'flow-body' }, this.msgEl, this.protoEl, this.controlsEl, this.scopeEl, this.linkEl,
      h('div', { class: 'flow-sub' }, 'Recent packets'), this.eventsEl, this.eventsEmpty);
    this.win = h('section', { class: 'flow-win', role: 'dialog', 'aria-label': 'Packet flow' }, head, this.bodyEl);
    if (pos) { this.win.style.left = pos.x + 'px'; this.win.style.top = pos.y + 'px'; this.win.style.right = 'auto'; }
    this.wrap.append(this.win);
    this._drag(head);
    this._renderAll();
  }

  _drag(handle) {
    handle.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || e.target.closest('button')) return;
      e.preventDefault();
      const box = this.win.getBoundingClientRect();
      const host = this.wrap.getBoundingClientRect();
      const ox = e.clientX - box.left; const oy = e.clientY - box.top;
      const move = (ev) => {
        const x = Math.max(0, Math.min(host.width - box.width, ev.clientX - host.left - ox));
        const y = Math.max(0, Math.min(host.height - 40, ev.clientY - host.top - oy));
        Object.assign(this.win.style, { left: x + 'px', top: y + 'px', right: 'auto' });
      };
      const up = () => {
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
        save('studio-flow-pos', { x: parseInt(this.win.style.left, 10) || 0, y: parseInt(this.win.style.top, 10) || 0 });
      };
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
    });
  }

  _setState(state, message) {
    this.state = state;
    this.message = message || '';
    if (!this.win) return;
    const labels = { starting: 'Starting', live: 'Live', paused: 'Paused', error: 'Stopped' };
    this.statusEl.className = `flow-status ${state}`;
    this.statusEl.textContent = labels[state];
    this.pauseBtn.replaceChildren(icon(state === 'live' ? 'pause' : 'play', { size: 14 }));
    this.pauseBtn.title = state === 'live' ? 'Pause' : 'Resume';
    const showMsg = state === 'error' || state === 'starting';
    this.msgEl.hidden = !showMsg;
    this.msgEl.className = `flow-msg ${state}`;
    if (showMsg) {
      this.msgEl.replaceChildren(h('span', {}, this.message));
      if (state === 'error') this.msgEl.append(h('button', { class: 'btn sm', onclick: () => this._start() }, 'Retry'));
    }
    this._update();
  }

  // Structural parts: protocol rows, controls, scope switch.
  _renderAll() {
    this._protoRows = new Map();
    this.protoEl.replaceChildren(...this.protocols.map((p) => {
      const meta = PROTOCOLS[p];
      const off = this.hidden.has(p);
      const bar = h('i', { style: `width:0%;background:${meta.color}` });
      const num = h('span', {}, '0');
      this._protoRows.set(p, { bar, num });
      return h('li', { class: `flow-proto ${off ? 'off' : ''}`, title: meta.about },
        h('button', { class: 'swatch-btn', title: off ? `Show ${meta.label}` : `Hide ${meta.label}`, 'aria-pressed': String(!off),
          onclick: () => this._toggleHidden(p) },
          h('span', { class: 'swatch', style: `--c:${meta.color}` })),
        h('span', { class: 'name' }, meta.label),
        h('span', { class: 'bar' }, bar),
        h('span', { class: 'rate' }, num, h('small', {}, ' pkt/s')),
        h('button', { class: 'icon-btn tiny', title: `Stop watching ${meta.label}`, onclick: () => this._removeProto(p) }, icon('close', { size: 11 })));
    }));

    const unused = Object.keys(PROTOCOLS).filter((p) => !this.protocols.includes(p));
    const full = this.protocols.length >= MAX_FILTERS;
    this.controlsEl.replaceChildren(
      h('select', { class: 'flow-add', disabled: full || !unused.length, title: full ? 'The watcher tracks up to 6 protocols. Remove one to add another.' : 'Watch another protocol',
        onchange: (e) => { if (e.target.value) this._addProto(e.target.value); } },
        h('option', { value: '' }, full ? 'Up to 6 protocols' : '+ Add protocol'),
        ...unused.map((p) => h('option', { value: p }, `${PROTOCOLS[p].label} · ${PROTOCOLS[p].about}`))),
      h('div', { class: 'seg', role: 'group', 'aria-label': 'Animation speed' },
        ...Object.keys(SPEEDS).map((sp) => h('button', { class: sp === this.speed ? 'on' : '', onclick: () => { this.speed = sp; save('studio-flow-speed', sp); this._renderAll(); } },
          sp[0].toUpperCase() + sp.slice(1)))));
    this._renderScope();
    this._update();
  }

  _renderScope() {
    const n = this.focus.size;
    const seg = h('div', { class: 'seg', role: 'group', 'aria-label': 'Which links show packets' },
      h('button', { class: this.mode === 'all' ? 'on' : '', onclick: () => this.setMode('all') }, 'All links'),
      h('button', { class: this.mode === 'selected' ? 'on' : '', onclick: () => this.setMode('selected') }, n ? `Selected (${n})` : 'Selected'));
    const hint = this.mode === 'selected'
      ? h('p', { class: 'flow-hint' }, n
        ? 'Click a link or node to switch to it. Shift-click to add or remove links.'
        : 'Click a link, or a node to take all its links. Shift-click to add more.',
        n ? h('button', { class: 'linkish', onclick: () => { this.focus.clear(); this._focusChanged(); } }, 'Clear') : null)
      : null;
    this.scopeEl.replaceChildren(h('div', { class: 'flow-scope-row' }, h('span', { class: 'flow-sub inline' }, 'Show'), seg));
    if (hint) this.scopeEl.append(hint);
  }

  // Per-tick: numbers, bars, selected links, new log rows.
  _update() {
    if (!this.win || !this._protoRows) return;
    const max = Math.max(1, ...Object.values(this.totals));
    for (const [p, row] of this._protoRows) {
      const v = this.totals[p] || 0;
      row.num.textContent = fmtRate(v);
      row.bar.style.width = `${(v / max) * 100}%`;
    }
    this._updateLinks();
    this._updateEvents();
  }

  _updateLinks() {
    const model = this.getModel();
    const ids = this.mode === 'selected' ? [...this.focus] : (this.selected ? [this.selected] : []);
    const links = model ? ids.map((id) => model.links.find((l) => l.id === id)).filter(Boolean) : [];
    this.linkEl.hidden = !links.length;
    if (!links.length) { this.linkEl.replaceChildren(); return; }
    const blocks = links.slice(0, 6).map((link) => {
      const r = this.rates.get(link.id) || { fwd: {}, rev: {} };
      const [a, b] = this._ends(link, 'fwd');
      const aIf = link.a.iface.name || link.a.iface.id;
      const bIf = link.b ? (link.b.iface.name || link.b.iface.id) : '';
      const rows = this.protocols.filter((p) => !this.hidden.has(p) && (r.fwd[p] || 0) + (r.rev[p] || 0) > 0);
      return h('div', { class: 'flow-link-item' },
        h('div', { class: 'flow-link-name' }, `${a} ${aIf}`, h('span', { class: 'muted' }, ' ⇄ '), `${b} ${bIf}`),
        rows.length
          ? h('table', {},
            h('tr', {}, h('th', {}, ''), h('th', {}, `${a} →`), h('th', {}, `← ${b}`)),
            ...rows.map((p) => h('tr', {},
              h('td', {}, h('span', { class: 'swatch', style: `--c:${PROTOCOLS[p].color}` }), PROTOCOLS[p].label),
              h('td', {}, fmtRate(r.fwd[p] || 0)), h('td', {}, fmtRate(r.rev[p] || 0)))))
          : h('p', { class: 'muted small' }, link.kind === 'serial' ? 'Serial links are not watched.' : 'No packets on this link right now.'));
    });
    const more = links.length > 6 ? h('p', { class: 'muted small' }, `and ${links.length - 6} more links`) : null;
    this.linkEl.replaceChildren(h('div', { class: 'flow-sub' }, links.length > 1 ? `Selected links (${links.length})` : 'Selected link'), ...blocks);
    if (more) this.linkEl.append(more);
  }

  _updateEvents() {
    const shown = this.events.filter((ev) => this._visible(ev.linkId) && !this.hidden.has(ev.proto)).slice(0, 30);
    const els = shown.map((ev) => ev.el || (ev.el = this._eventEl(ev)));
    const cur = this.eventsEl.children;
    const same = cur.length === els.length && els.every((el, i) => cur[i] === el);
    if (!same) this.eventsEl.replaceChildren(...els);
    this.eventsEmpty.hidden = els.length > 0;
    this.eventsEmpty.textContent = this.state !== 'live' ? '—'
      : this.mode === 'selected' && !this.focus.size ? 'Pick one or more links to see their packets.'
        : 'Waiting for packets… try a ping between two nodes.';
  }

  _eventEl(ev) {
    const meta = PROTOCOLS[ev.proto];
    // "new" flashes the row once; removed afterwards so re-inserting the row
    // (when the list changes) doesn't flash it again.
    const li = h('li', { class: 'new', title: 'Show packet details', onclick: () => this.openPacket(ev) },
      h('time', {}, clock(ev.ts)),
      h('span', { class: 'tag', style: `--c:${meta.color}` }, meta.label),
      h('span', { class: 'path' }, `${ev.from} → ${ev.to}`),
      h('span', { class: 'sum' }, ev.summary));
    li.addEventListener('animationend', () => li.classList.remove('new'), { once: true });
    return li;
  }

  _toggleHidden(p) {
    if (this.hidden.has(p)) this.hidden.delete(p); else this.hidden.add(p);
    save('studio-flow-hidden', [...this.hidden]);
    for (const pk of this.packets) if (pk.proto === p) pk.el.remove();
    this.packets = this.packets.filter((pk) => pk.proto !== p);
    this._applyGlow();
    this._renderAll();
  }

  _addProto(p) {
    if (this.protocols.length >= MAX_FILTERS || this.protocols.includes(p)) return;
    // Keep "Other" last so the list reads named protocols first.
    const i = this.protocols.indexOf('all');
    if (i >= 0 && p !== 'all') this.protocols.splice(i, 0, p); else this.protocols.push(p);
    save('studio-flow-protocols', this.protocols);
    this._renderAll();
    this._start();
  }

  _removeProto(p) {
    if (this.protocols.length <= 1) return;
    this.protocols = this.protocols.filter((x) => x !== p);
    save('studio-flow-protocols', this.protocols);
    for (const pk of this.packets) if (pk.proto === p) pk.el.remove();
    this.packets = this.packets.filter((pk) => pk.proto !== p);
    this._renderAll();
    this._start();
  }
}
