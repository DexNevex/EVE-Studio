// Console output highlighting, in the spirit of iTerm2's "Highlight Text"
// triggers: each rule is a regex plus colors. Matches are painted with xterm.js
// decorations after the text is drawn, so the device's own output, escape
// codes and cursor movement are never changed.
import { DEFAULT_RULES } from './highlight-rules.js';

const ON_KEY = 'studio-hl-on';
const RULES_KEY = 'studio-hl-rules';
const MAX_ROWS = 400; // rows rescanned per pass at most

export function highlightOn() {
  try { return localStorage.getItem(ON_KEY) !== '0'; } catch { return true; }
}
export function setHighlightOn(on) {
  try { localStorage.setItem(ON_KEY, on ? '1' : '0'); } catch { /* storage off */ }
  window.dispatchEvent(new CustomEvent('studio:highlight'));
}

export function customRules() {
  try { const r = JSON.parse(localStorage.getItem(RULES_KEY) || 'null'); return Array.isArray(r) && r.length ? r : null; } catch { return null; }
}
export function currentRules() { return customRules() || DEFAULT_RULES; }
export function setCustomRules(rules) {
  try { if (rules) localStorage.setItem(RULES_KEY, JSON.stringify(rules)); else localStorage.removeItem(RULES_KEY); } catch { /* storage off */ }
  compiled = null;
  window.dispatchEvent(new CustomEvent('studio:highlight'));
}

// iTerm2 profile JSON (Profiles > Other Actions > Save Profile as JSON), a
// list of profiles, or Studio's own [{re, flags, fg, bg}] list.
export function rulesFromJson(text) {
  const data = JSON.parse(text);
  const profiles = Array.isArray(data) ? data : data.Profiles || data['New Bookmarks'] || [data];
  const out = [];
  for (const p of profiles) {
    if (p && typeof p.re === 'string') { out.push({ re: p.re, flags: p.flags || '', fg: p.fg || null, bg: p.bg || null }); continue; }
    for (const t of (p && p.Triggers) || []) {
      if (!t || t.action !== 'HighlightTrigger' || typeof t.regex !== 'string') continue;
      let re = t.regex, flags = '';
      if (re.includes('(?i)')) { flags = 'i'; re = re.split('(?i)').join(''); }
      const m = String(t.parameter || '').match(/\{(#[0-9a-f]{6})?,(#[0-9a-f]{6})?\}/i);
      out.push({ re, flags, fg: m && m[1] ? m[1] : null, bg: m && m[2] ? m[2] : null });
    }
  }
  const ok = out.filter((r) => { try { new RegExp(r.re, r.flags); return r.fg || r.bg; } catch { return false; } });
  if (!ok.length) throw new Error('No highlight rules found in that file.');
  return ok;
}

let compiled = null;
function rules() {
  if (!compiled) {
    compiled = [];
    for (const r of currentRules()) {
      try { compiled.push({ re: new RegExp(r.re, 'g' + (r.flags || '').replace(/g/g, '')), fg: r.fg || undefined, bg: r.bg || undefined }); } catch { /* skip a rule JS can't parse */ }
    }
    // xterm.js shows the first decoration's color where two overlap; iTerm2
    // lets the later rule win. Paint in reverse so later rules come first.
    compiled.reverse();
  }
  return compiled;
}

export class Highlighter {
  constructor(term) {
    this.term = term;
    this.decos = new Set(); // live decorations; each knows its row through its marker
    this.dirtyFrom = null;
    this.raf = 0;
    this.on = highlightOn() && typeof term.registerDecoration === 'function';
    this._toggle = () => { this.on = highlightOn() && typeof term.registerDecoration === 'function'; this.clear(); if (this.on) this.rescanVisible(); };
    window.addEventListener('studio:highlight', this._toggle);
  }

  // Call with each chunk of output.
  write(data) {
    const b = this.term.buffer.active;
    const row = b.baseY + b.cursorY;
    this.term.write(data, () => this._mark(row));
  }

  _mark(fromRow) {
    if (!this.on) return;
    this.dirtyFrom = this.dirtyFrom === null ? fromRow : Math.min(this.dirtyFrom, fromRow);
    if (!this.raf) this.raf = requestAnimationFrame(() => { this.raf = 0; this._scan(); });
  }

  rescanVisible() {
    const b = this.term.buffer.active;
    this._mark(Math.max(0, b.viewportY));
  }

  _scan() {
    if (!this.on || this.dirtyFrom === null) return;
    const t = this.term, b = t.buffer.active;
    const cursorRow = b.baseY + b.cursorY;
    const last = Math.min(b.length - 1, Math.max(cursorRow, b.baseY + t.rows - 1));
    const first = Math.max(this.dirtyFrom, last - MAX_ROWS);
    this.dirtyFrom = null;
    // Rows move when scrollback is trimmed, so find old paint by marker line.
    const byRow = new Map();
    for (const d of this.decos) {
      if (d.isDisposed || d.marker.isDisposed) { this.decos.delete(d); continue; }
      const l = d.marker.line;
      if (l >= first && l <= last) { if (!byRow.has(l)) byRow.set(l, []); byRow.get(l).push(d); }
    }
    try {
      for (let row = first; row <= last; row++) this._paintRow(row, cursorRow, byRow.get(row));
    } catch (e) {
      this.on = false; // this xterm build can't decorate: show plain output
      console.warn('Console highlighting turned off:', e && e.message);
    }
  }

  _paintRow(row, cursorRow, old) {
    if (old) for (const d of old) { d.dispose(); this.decos.delete(d); }
    const line = this.term.buffer.active.getLine(row);
    if (!line) return;
    const text = line.translateToString(true);
    if (!text.trim()) return;
    const made = [];
    for (const r of rules()) {
      r.re.lastIndex = 0;
      let m;
      while ((m = r.re.exec(text)) !== null) {
        if (!m[0].length) { r.re.lastIndex++; continue; }
        const marker = this.term.registerMarker(row - cursorRow);
        if (!marker) continue;
        const d = this.term.registerDecoration({ marker, x: m.index, width: m[0].length, foregroundColor: r.fg, backgroundColor: r.bg, layer: 'top' });
        if (d) {
          d.onDispose(() => { marker.dispose(); this.decos.delete(d); });
          made.push(d);
          this.decos.add(d);
        } else marker.dispose();
        if (made.length > 60) break;
      }
    }
  }

  clear() {
    for (const d of [...this.decos]) d.dispose();
    this.decos.clear();
  }

  dispose() {
    cancelAnimationFrame(this.raf);
    window.removeEventListener('studio:highlight', this._toggle);
    this.clear();
  }
}
