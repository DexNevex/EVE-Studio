// Bottom console dock, one tab per node.
// PNET v8: xterm.js over PNET's telnet bridge (token_mint.php -> wss /telnet/),
// using PNET's own vendored xterm.js, loaded the first time a console opens.
// PNETLab 4.x / EVE-NG: xterm.js over Studio's console bridge (/studio/ws/)
// when it's installed, otherwise the platform's Guacamole client in a frame.
// Text consoles get output highlighting (highlight.js).
// VNC/RDP nodes on v8 use PNET's own single-node console page in a frame.
// Any tab can pop out into its own resizable window and come back.
import { api } from './api.js';
import { h, errorText, toast } from './ui.js';
import { GUAC, PLATFORM } from './flavor.js';
import { Highlighter } from './highlight.js';

const enc = new TextEncoder();

// v8 console lane, mirroring PNET's console-init.js laneOf().
export function consoleLane(node) {
  const c = String((node.raw && node.raw.console) || node.console || '').toLowerCase();
  if (c === 'vnc') return 'vnc';
  if (c === 'rdp' || c === 'rdp-tls') return 'rdp';
  const image = String((node.raw && node.raw.image) || node.image || '');
  if ((!c || c === 'telnet' || c === 'bash') && /eve-(?:chrome|firefox|desktop)-/i.test(image)) return 'rdp';
  return 'telnet';
}
// Long pastes go out a line at a time: IOS/IOL consoles drop characters when a
// whole config block arrives in one burst.
const PACE_MS = 35;
const PACE_MIN = 120; // single-line input shorter than this (typing) is sent as is

function copyText(text) {
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text).catch(() => fallbackCopy(text));
  } else fallbackCopy(text);
}
function fallbackCopy(text) {
  const ta = document.createElement('textarea');
  ta.value = text; ta.style.cssText = 'position:fixed;opacity:0;left:-9999px';
  document.body.append(ta); ta.select();
  try { document.execCommand('copy'); } catch { /* nothing else to try */ }
  ta.remove();
}

const v8PageUrl = (node) => `/console/console.html?node=${encodeURIComponent(node.id)}`;

let xtermReady = null;
function loadXterm() {
  if (typeof window.Terminal === 'function') return Promise.resolve();
  if (!xtermReady) {
    const add = (src) => new Promise((ok, bad) => {
      const s = document.createElement('script');
      s.src = src; s.onload = ok; s.onerror = bad;
      document.head.append(s);
    });
    const css = document.createElement('link');
    // Studio's own copy (xterm.js, MIT), so EVE-NG and 4.x have it too.
    css.rel = 'stylesheet'; css.href = 'js/vendor/xterm.css';
    document.head.insertBefore(css, document.querySelector('link[href="css/studio.css"]'));
    xtermReady = add('js/vendor/xterm.js').then(() => add('js/vendor/addon-fit.js'))
      .catch((e) => { xtermReady = null; throw e; });
  }
  return xtermReady;
}

// Console font: Settings > Consoles. Monaco first (macOS, and what iTerm2
// uses by default), then other monospace fonts for Windows and Linux.
const FONT_FALLBACK = 'ui-monospace, SFMono-Regular, Menlo, Consolas, "DejaVu Sans Mono", monospace';
export function termFont() {
  let name = 'Monaco', size = 14;
  try {
    name = localStorage.getItem('studio-term-font') || name;
    size = Number(localStorage.getItem('studio-term-size')) || size;
  } catch { /* storage off */ }
  return { name, size: Math.min(28, Math.max(9, size)) };
}
export function setTermFont(name, size) {
  try {
    if (name !== undefined) localStorage.setItem('studio-term-font', name);
    if (size !== undefined) localStorage.setItem('studio-term-size', String(size));
  } catch { /* storage off */ }
  window.dispatchEvent(new CustomEvent('studio:termfont'));
}
const fontStack = (name) => (name ? `"${name.replace(/["\\]/g, '')}", ${FONT_FALLBACK}` : FONT_FALLBACK);

export class ConsoleDock {
  constructor(container, { onToggle } = {}) {
    this.tabs = new Map(); // nodeId -> tab
    this.active = null;
    this.onToggle = onToggle;
    this.collapsed = true;
    this.height = Number(localStorage.getItem('studio-dock-h')) || 300;
    // Font changed in Settings: apply to open text consoles.
    this._onFont = () => {
      const f = termFont();
      for (const t of this.tabs.values()) {
        if (!t.term) continue;
        t.term.options.fontFamily = fontStack(f.name);
        t.term.options.fontSize = f.size;
      }
      this._fitActive();
    };
    window.addEventListener('studio:termfont', this._onFont);

    this.tabBar = h('div', { class: 'dock-tabs', role: 'tablist' });
    this.body = h('div', { class: 'dock-body' });
    this.empty = h('div', { class: 'dock-empty' }, 'Double-click a running node, or use its Console button, to open a console here.');
    this.body.append(this.empty);
    this.toggleBtn = h('button', { class: 'dock-toggle', title: 'Show or hide consoles', onclick: () => this.toggle() }, 'Consoles');
    this.resizer = h('div', { class: 'dock-resizer', title: 'Drag to resize' });
    this.el = h('section', { class: 'dock collapsed', 'aria-label': 'Consoles' },
      this.resizer,
      h('div', { class: 'dock-head' }, this.toggleBtn, this.tabBar,
        h('div', { class: 'dock-tools' },
          h('button', { class: 'btn ghost sm', title: 'Paste your clipboard into the open console (Cmd+V works too)', onclick: () => this.pasteActive() }, 'Paste'),
          h('button', { class: 'btn ghost sm', title: 'Close all consoles', onclick: () => this.closeAll() }, 'Close all'))),
      this.body);
    container.append(this.el);
    this._bindResize();
    this._applyHeight();
    this._onResize = () => this._fitActive();
    window.addEventListener('resize', this._onResize);
  }

  _bindResize() {
    let start = null;
    this.resizer.addEventListener('pointerdown', (e) => {
      start = { y: e.clientY, h: this.height };
      this.resizer.setPointerCapture(e.pointerId);
      document.body.classList.add('resizing');
    });
    this.resizer.addEventListener('pointermove', (e) => {
      if (!start) return;
      this.height = Math.min(window.innerHeight - 160, Math.max(140, start.h + (start.y - e.clientY)));
      this._applyHeight();
    });
    this.resizer.addEventListener('pointerup', () => {
      start = null;
      document.body.classList.remove('resizing');
      localStorage.setItem('studio-dock-h', String(this.height));
      this._fitActive();
    });
  }

  _applyHeight() {
    this.el.style.setProperty('--dock-h', this.height + 'px');
  }

  toggle(force) {
    this.collapsed = force === undefined ? !this.collapsed : !force;
    this.el.classList.toggle('collapsed', this.collapsed);
    this.onToggle && this.onToggle(!this.collapsed);
    if (!this.collapsed) setTimeout(() => this._fitActive(), 50);
  }

  async open(node) {
    this.toggle(true);
    if (this.tabs.has(node.id)) { this.activate(node.id); return; }
    if (GUAC && (consoleLane(node) !== 'telnet' || !(await api.textConsoleAvailable()))) {
      if (!this.tabs.has(node.id)) this._openFrame(node, () => api.consoleUrl(node.id));
      return;
    }
    if (!GUAC && consoleLane(node) !== 'telnet') { this._openFrame(node, async () => v8PageUrl(node)); return; }
    try { await loadXterm(); } catch { /* reported below */ }
    if (this.tabs.has(node.id)) { this.activate(node.id); return; }
    if (typeof window.Terminal !== 'function') {
      this.body.replaceChildren(h('div', { class: 'dock-empty' }, 'The console library (js/vendor/xterm.js) did not load.'));
      return;
    }
    this.empty.remove();
    const pane = h('div', { class: 'term-pane', role: 'tabpanel' });
    const stateDot = h('span', { class: 'conn-dot connecting', 'aria-hidden': 'true' });
    const btn = this._tabButton(node, stateDot);
    this.body.append(pane);

    const term = new window.Terminal({
      cursorBlink: true, fontSize: termFont().size, scrollback: 5000, convertEol: false, allowProposedApi: true, // decorations (highlighting)
      fontFamily: fontStack(termFont().name),
      theme: { background: '#0b1220', foreground: '#d7e1f2', cursor: '#5eead4', selectionBackground: '#2b3e63' },
    });
    const fit = window.FitAddon ? new window.FitAddon.FitAddon() : null;
    if (fit) term.loadAddon(fit);
    term.open(pane);

    const tab = { node, pane, btn, term, fit, ws: null, dot: stateDot, closed: false, retry: 0,
      hl: new Highlighter(term), popUrl: GUAC ? () => api.consoleUrl(node.id) : async () => v8PageUrl(node) };
    this.tabs.set(node.id, tab);
    term.onData((d) => this._send(tab, d));
    this._bindClipboard(tab);
    term.onResize(({ cols, rows }) => {
      if (tab.ws && tab.ws.readyState === WebSocket.OPEN) tab.ws.send(JSON.stringify({ type: 'resize', cols, rows }));
    });
    this.activate(node.id);
    this._connect(tab);
  }

  // ---------- typing, paste and copy (telnet tabs) ----------
  _send(tab, d) {
    if (!tab.ws || tab.ws.readyState !== WebSocket.OPEN) return;
    const lines = (d.match(/\r\n|\r|\n/g) || []).length;
    if (d.length < PACE_MIN && lines < 2 && !(tab.queue && tab.queue.length)) { tab.ws.send(enc.encode(d)); return; }
    // Keep each line with its CR so the device sees whole commands.
    const parts = d.match(/[^\r\n]*(?:\r\n|\r|\n)|[^\r\n]+$/g) || [d];
    tab.queue = (tab.queue || []).concat(parts);
    if (!tab.pacer) this._drain(tab);
  }

  _drain(tab) {
    const next = tab.queue && tab.queue.shift();
    if (next === undefined || tab.closed || !tab.ws || tab.ws.readyState !== WebSocket.OPEN) { tab.pacer = null; tab.queue = []; return; }
    tab.ws.send(enc.encode(next));
    tab.pacer = setTimeout(() => this._drain(tab), PACE_MS);
  }

  _bindClipboard(tab) {
    const { term } = tab;
    const doPaste = (text) => { if (text) { term.paste(text); term.focus(); } };
    // xterm.js already pastes on Cmd+V (Mac). Add the Linux/Windows terminal
    // keys too, and keep Ctrl+V as a control character for the device.
    term.attachCustomKeyEventHandler((e) => {
      if (e.type !== 'keydown') return true;
      const k = e.key.toLowerCase();
      if ((e.ctrlKey && e.shiftKey && k === 'v') || (e.shiftKey && e.key === 'Insert')) {
        e.preventDefault();
        this._readClipboard().then((t) => (t === null ? this._pasteDialog(tab, doPaste) : doPaste(t)));
        return false;
      }
      if ((e.ctrlKey && e.shiftKey && k === 'c') || (e.metaKey && k === 'c')) {
        const sel = term.getSelection();
        if (sel) { copyText(sel); e.preventDefault(); return false; }
      }
      return true;
    });
    // Copy on select, like PNET's console and most terminals.
    term.onSelectionChange(() => { const sel = term.getSelection(); if (sel) copyText(sel); });
    // Right-click pastes. If the browser won't hand over the clipboard, a small
    // box takes the text instead.
    term.element.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      this._readClipboard().then((t) => (t === null || t === '' ? this._pasteDialog(tab, doPaste) : doPaste(t)));
    });
  }

  async _readClipboard(win = window) {
    const nav = win.navigator;
    if (!nav.clipboard || !nav.clipboard.readText) return null;
    try { return await nav.clipboard.readText(); } catch { return null; }
  }

  // Dock "Paste" button: whichever console is in front.
  async pasteActive() {
    const t = this.tabs.get(this.active);
    if (!t || t.closed || t.win) return;
    if (t.term) {
      const text = await this._readClipboard();
      const put = (x) => { if (x) { t.term.paste(x); t.term.focus(); } };
      if (text) put(text); else this._pasteDialog(t, put);
      return;
    }
    if (t.frame) this._pasteFrame(t);
  }

  // ---------- paste into Guacamole consoles (4.x) ----------
  // Guacamole turns Cmd+V into a keystroke for the device, so the text never
  // arrives. The frame is same-origin: catch the paste keys before Guacamole
  // does and type the clipboard into the device instead. Typed keystrokes work
  // for telnet and VNC/RDP screens alike (a Windows login ignores clipboards).
  _guacClient(tab) {
    try {
      const w = tab.frame && tab.frame.contentWindow;
      if (!w || !w.angular) return null;
      const inj = w.angular.element(w.document.body).injector();
      const clients = inj && inj.get('guacClientManager').getManagedClients();
      const mc = clients && Object.values(clients)[0];
      return mc && mc.client ? mc.client : null;
    } catch { return null; }
  }

  _bindFramePaste(tab, frame) {
    let w;
    try { w = frame.contentWindow; if (!w || !w.document) return; } catch { return; } // not same-origin
    w.addEventListener('keydown', (e) => {
      const k = (e.key || '').toLowerCase();
      const isPaste = (e.metaKey && !e.ctrlKey && k === 'v') || (e.ctrlKey && e.shiftKey && k === 'v') || (e.shiftKey && e.key === 'Insert');
      if (!isPaste || !this._guacClient(tab)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      this._pasteFrame(tab);
    }, true);
  }

  async _pasteFrame(tab) {
    if (!this._guacClient(tab)) {
      toast('This console does not accept pasted text from Studio. Use its own clipboard menu.', 'info');
      return;
    }
    let text = null;
    try { text = await this._readClipboard(tab.frame.contentWindow); } catch { /* fall through */ }
    if (text === null || text === '') text = await this._readClipboard();
    if (text) this._typeGuac(tab, text);
    else this._pasteDialog(tab, (t) => this._typeGuac(tab, t));
  }

  _typeGuac(tab, text) {
    const client = this._guacClient(tab);
    if (!client || !text) return;
    // Let go of modifiers still "held" from Cmd+V, or a Windows guest sees Win+letters.
    for (const ks of [0xFFE1, 0xFFE2, 0xFFE3, 0xFFE4, 0xFFE7, 0xFFE8, 0xFFE9, 0xFFEA, 0xFFEB, 0xFFEC]) client.sendKeyEvent(0, ks);
    const keysym = (ch) => {
      const c = ch.codePointAt(0);
      if (ch === '\r' || ch === '\n') return 0xFF0D;
      if (ch === '\t') return 0xFF09;
      return c <= 0xFF ? c : 0x01000000 | c;
    };
    const lines = text.replace(/\r\n?/g, '\n').split('\n');
    tab.typeQueue = (tab.typeQueue || []).concat(lines.map((l, i) => (i < lines.length - 1 ? l + '\n' : l)).filter(Boolean));
    if (tab.typing) return;
    const step = () => {
      const line = tab.typeQueue.shift();
      if (line === undefined || tab.closed) { tab.typing = null; return; }
      const c = this._guacClient(tab);
      if (!c) { tab.typing = null; tab.typeQueue = []; return; }
      for (const ch of line) { const ks = keysym(ch); c.sendKeyEvent(1, ks); c.sendKeyEvent(0, ks); }
      tab.typing = setTimeout(step, PACE_MS + Math.min(line.length, 200));
    };
    step();
    try { tab.frame.focus(); } catch { /* ignore */ }
  }

  _pasteDialog(tab, onPaste) {
    const old = tab.pane.querySelector('.paste-box');
    if (old) old.remove();
    const ta = h('textarea', { class: 'paste-text', rows: 6, placeholder: 'Paste here (Cmd+V), then press Send', spellcheck: 'false' });
    const close = () => { box.remove(); this._focus(tab); };
    const send = () => { const t = ta.value; close(); onPaste(t.replace(/\r?\n/g, '\r')); };
    ta.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { e.preventDefault(); close(); }
      else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); send(); }
    });
    const box = h('div', { class: 'paste-box', role: 'dialog', 'aria-label': `Paste to ${tab.node.name}` },
      h('div', { class: 'paste-head' }, `Paste to ${tab.node.name}`),
      ta,
      h('div', { class: 'paste-actions' },
        h('span', { class: 'muted' }, 'Cmd+Enter to send, Esc to cancel'),
        h('button', { class: 'btn ghost sm', onclick: close }, 'Cancel'),
        h('button', { class: 'btn sm', onclick: send }, 'Send')));
    tab.pane.append(box);
    setTimeout(() => ta.focus(), 0);
  }

  _tabButton(node, dot) {
    const btn = h('button', { class: 'dock-tab', role: 'tab', onclick: () => this.activate(node.id), title: node.name },
      dot, h('span', { class: 'dock-tab-name' }, node.name),
      h('span', { class: 'dock-tab-pop', title: 'Pop out into its own window', onclick: (e) => { e.stopPropagation(); this.popOut(node.id); } }, '↗'),
      h('span', { class: 'dock-tab-close', title: 'Close', onclick: (e) => { e.stopPropagation(); this.close(node.id); } }, '×'));
    this.tabBar.append(btn);
    return btn;
  }

  // ---------- pop-out windows ----------
  // The dock releases its session first (Guacamole/VNC allow one viewer per
  // link), then the window gets a fresh one. The tab stays as a placeholder.
  async popOut(id) {
    const t = this.tabs.get(id);
    if (!t || t.closed) return;
    if (t.win && !t.win.closed) { t.win.focus(); return; }
    // Open synchronously so the popup blocker sees the click.
    const w = window.open('', `studio-console-${id}`, 'popup,width=1280,height=820');
    if (!w) { toast('Your browser blocked the pop-up window. Allow pop-ups for this site and try again.', 'error'); return; }
    try { w.document.title = `${t.node.name}: console`; w.document.body.style.cssText = 'margin:0;background:#0b1220;color:#9fb0c8;font:14px system-ui;display:grid;place-items:center;height:100vh'; w.document.body.textContent = `Opening ${t.node.name}…`; } catch { /* already navigated */ }
    this._release(t);
    let url;
    try { url = await (t.popUrl || t.urlFn)(); } catch (e) { w.close(); this._popNote(t, errorText(e)); return; }
    if (t.closed) { w.close(); return; }
    w.location.href = url;
    t.win = w;
    this._setState(t, 'popped');
    t.btn.classList.add('popped');
    this._popNote(t);
    clearInterval(t.winTimer);
    t.winTimer = setInterval(() => {
      if (t.closed || !t.win || t.win.closed) { clearInterval(t.winTimer); if (!t.closed && t.win) { t.win = null; this._popNote(t, null, true); } }
    }, 1000);
  }

  // Straight to a window, for a node with no dock tab (menu / inspector).
  async popOutNode(node) {
    if (this.tabs.has(node.id)) { this.popOut(node.id); return; }
    const w = window.open('', `studio-console-${node.id}`, 'popup,width=1280,height=820');
    if (!w) throw new Error('Your browser blocked the pop-up window. Allow pop-ups for this site.');
    try { w.document.title = `${node.name}: console`; w.document.body.textContent = `Opening ${node.name}…`; } catch { /* ignore */ }
    try { w.location.href = GUAC ? await api.consoleUrl(node.id) : v8PageUrl(node); } catch (e) { w.close(); throw e; }
  }

  popIn(id) {
    const t = this.tabs.get(id);
    if (!t) return;
    clearInterval(t.winTimer);
    if (t.win && !t.win.closed) t.win.close();
    clearTimeout(t.pacer); t.queue = [];
    clearTimeout(t.typing); t.typeQueue = [];
    t.win = null;
    t.btn.classList.remove('popped');
    if (t.note) { t.note.remove(); t.note = null; }
    t.pane.classList.remove('is-popped');
    if (t.term) {
      if (t.hl) t.hl.clear();
      t.term.reset();
      this.activate(id);
      this._connect(t);
    } else {
      this.activate(id);
      this._connectFrame(t);
    }
  }

  // Drop the dock's own session for this tab without closing the tab.
  _release(t) {
    if (t.ws) { const ws = t.ws; t.ws = null; ws.onclose = null; ws.onmessage = null; try { ws.close(); } catch { /* ignore */ } }
    if (t.frame) { const f = t.frame; t.frame = null; f.src = 'about:blank'; f.remove(); }
  }

  _popNote(t, error, windowClosed) {
    const body = error
      ? [h('p', {}, error), h('button', { class: 'btn ghost sm', onclick: () => this.popOut(t.node.id) }, 'Try again')]
      : windowClosed
        ? [h('p', {}, `The window for ${t.node.name} was closed.`),
          h('div', { class: 'pop-actions' },
            h('button', { class: 'btn sm', onclick: () => this.popIn(t.node.id) }, 'Open here'),
            h('button', { class: 'btn ghost sm', onclick: () => this.popOut(t.node.id) }, 'Pop out again'))]
        : [h('p', {}, `${t.node.name} is open in its own window. Resize it and keep the topology in view.`),
          h('div', { class: 'pop-actions' },
            h('button', { class: 'btn sm', onclick: () => t.win && !t.win.closed && t.win.focus() }, 'Show window'),
            h('button', { class: 'btn ghost sm', onclick: () => this.popIn(t.node.id) }, 'Bring back here'))];
    if (windowClosed || error) { this._setState(t, error ? 'error' : 'disconnected'); t.btn.classList.remove('popped'); }
    const note = h('div', { class: 'dock-empty pop-note' }, ...body);
    if (t.note) t.note.replaceWith(note); else t.pane.append(note);
    t.note = note;
    t.pane.classList.add('is-popped');
  }

  // 4.x: Guacamole session in a frame. PNET hands out a one-time link per open.
  _openFrame(node, urlFn) {
    this.empty.remove();
    const pane = h('div', { class: 'term-pane frame-pane', role: 'tabpanel' });
    const dot = h('span', { class: 'conn-dot connecting', 'aria-hidden': 'true' });
    const btn = this._tabButton(node, dot);
    this.body.append(pane);
    const tab = { node, pane, btn, term: null, fit: null, frame: null, dot, closed: false, urlFn };
    this.tabs.set(node.id, tab);
    this.activate(node.id);
    this._connectFrame(tab);
  }

  async _connectFrame(tab) {
    if (tab.closed) return;
    this._setState(tab, 'connecting');
    let url;
    try {
      url = await tab.urlFn();
    } catch (e) {
      if (tab.closed) return;
      this._setState(tab, 'error');
      tab.pane.replaceChildren(h('div', { class: 'dock-empty' },
        h('p', {}, errorText(e)), h('p', { class: 'muted' }, 'Is the node running?'),
        h('button', { class: 'btn ghost sm', onclick: () => this._connectFrame(tab) }, 'Retry')));
      return;
    }
    if (tab.closed) return;
    const frame = h('iframe', { class: 'console-frame', src: url, title: `Console: ${tab.node.name}`, allow: 'clipboard-read; clipboard-write' });
    frame.addEventListener('load', () => { if (!tab.closed && tab.frame === frame) { this._bindFramePaste(tab, frame); this._setState(tab, 'connected'); if (this.active === tab.node.id) this._focus(tab); } });
    tab.frame = frame;
    tab.note = null;
    tab.pane.classList.remove('is-popped');
    tab.pane.replaceChildren(frame);
  }

  _focus(t) {
    if (t.term) t.term.focus();
    else if (t.frame) { try { t.frame.focus(); t.frame.contentWindow.focus(); } catch { /* not loaded */ } }
  }

  _setState(tab, state) {
    tab.dot.className = `conn-dot ${state}`;
    tab.btn.title = `${tab.node.name}: ${state}`;
  }

  async _connect(tab) {
    if (tab.closed) return;
    this._setState(tab, 'connecting');
    let wsUrl;
    try {
      wsUrl = await api.consoleSocket(tab.node.id, tab.term.cols, tab.term.rows);
    } catch (e) {
      this._setState(tab, 'error');
      tab.term.write(`\r\n\x1b[31m${errorText(e)}\x1b[0m\r\n`);
      tab.term.write('\x1b[90mIs the node running? Press Enter to retry.\x1b[0m\r\n');
      const d = tab.term.onData((x) => { if (x === '\r') { d.dispose(); this._connect(tab); } });
      return;
    }
    const ws = new WebSocket(wsUrl);
    let opened = false;
    ws.binaryType = 'arraybuffer';
    const dec = new TextDecoder();
    tab.ws = ws;
    ws.onopen = () => {
      opened = true;
      tab.retry = 0;
      this._setState(tab, 'connected');
      ws.send(JSON.stringify({ type: 'resize', cols: tab.term.cols, rows: tab.term.rows }));
      ws.send(enc.encode('\r'));
    };
    ws.onmessage = (e) => {
      const text = typeof e.data === 'string' ? e.data : dec.decode(new Uint8Array(e.data), { stream: true });
      tab.hl.write(text);
      if (this.active !== tab.node.id) tab.btn.classList.add('unread');
    };
    ws.onclose = () => {
      if (tab.closed) return;
      this._setState(tab, 'disconnected');
      tab.term.write(opened ? '\r\n\x1b[90m[Disconnected. Press Enter to reconnect.]\x1b[0m\r\n'
        : '\r\n\x1b[31mCould not open the console.\x1b[0m \x1b[90mIs the node running? Press Enter to retry.\x1b[0m\r\n');
      const d = tab.term.onData((x) => { if (x === '\r') { d.dispose(); this._connect(tab); } });
    };
  }

  activate(id) {
    this.active = id;
    for (const [tid, t] of this.tabs) {
      const on = tid === id;
      t.pane.style.display = on ? '' : 'none';
      t.btn.classList.toggle('active', on);
      t.btn.setAttribute('aria-selected', on ? 'true' : 'false');
      if (on) t.btn.classList.remove('unread');
    }
    this._fitActive();
    const t = this.tabs.get(id);
    if (t) setTimeout(() => this._focus(t), 0);
  }

  _fitActive() {
    const t = this.tabs.get(this.active);
    if (t && t.fit && !this.collapsed) { try { t.fit.fit(); } catch { /* not visible yet */ } }
  }

  close(id) {
    const t = this.tabs.get(id);
    if (!t) return;
    t.closed = true;
    try { t.ws && t.ws.close(); } catch { /* ignore */ }
    clearInterval(t.winTimer);
    if (t.win && !t.win.closed) t.win.close();
    if (t.hl) t.hl.dispose();
    if (t.term) t.term.dispose();
    if (t.frame) t.frame.src = 'about:blank';
    t.pane.remove();
    t.btn.remove();
    this.tabs.delete(id);
    if (this.active === id) {
      const next = this.tabs.keys().next();
      if (!next.done) this.activate(next.value);
      else { this.active = null; this.body.append(this.empty); }
    }
  }

  closeAll() { for (const id of [...this.tabs.keys()]) this.close(id); }

  renameNode(id, name) {
    const t = this.tabs.get(id);
    if (t) { t.node.name = name; t.btn.querySelector('.dock-tab-name').textContent = name; }
  }

  destroy() {
    this.closeAll();
    window.removeEventListener('resize', this._onResize);
    window.removeEventListener('studio:termfont', this._onFont);
  }
}
