// Small DOM helpers, toasts and modal dialogs. No frameworks.

export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (k === 'html') el.innerHTML = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) {
    if (c === undefined || c === null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

const SVGNS = 'http://www.w3.org/2000/svg';
export function s(tag, attrs = {}, ...children) {
  const el = document.createElementNS(SVGNS, tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.setAttribute('class', v);
    else el.setAttribute(k, v);
  }
  for (const c of children.flat()) {
    if (c === undefined || c === null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

export function toast(message, kind = 'info', ms = 3800) {
  const root = document.getElementById('toasts');
  const t = h('div', { class: `toast ${kind}`, role: kind === 'error' ? 'alert' : 'status' }, message);
  root.append(t);
  setTimeout(() => { t.classList.add('out'); setTimeout(() => t.remove(), 300); }, ms);
  return t;
}

export function errorText(e) {
  return (e && e.message) ? e.message : String(e);
}

// Modal with a form. fields: [{name,label,type,value,options,min,max,step,help}]
// Resolves to an object of values, or null when cancelled.
export function formDialog({ title, fields = [], submit = 'Save', danger = false, message }) {
  return new Promise((resolve) => {
    const root = document.getElementById('modal-root');
    const inputs = {};
    const form = h('form', { class: 'modal-body' });
    if (message) form.append(h('p', { class: 'modal-msg' }, message));
    for (const f of fields) {
      let input;
      if (f.type === 'select') {
        input = h('select', { name: f.name },
          ...Object.entries(f.options).map(([v, label]) =>
            h('option', { value: v, selected: String(v) === String(f.value) || undefined }, label)));
      } else if (f.type === 'checkbox') {
        input = h('input', { type: 'checkbox', name: f.name, checked: f.value ? true : undefined });
      } else {
        input = h('input', {
          type: f.type || 'text', name: f.name, value: f.value ?? '',
          min: f.min, max: f.max, step: f.step, placeholder: f.placeholder,
        });
      }
      inputs[f.name] = input;
      form.append(h('label', { class: `field ${f.type === 'checkbox' ? 'check' : ''}` },
        h('span', {}, f.label), input, f.help ? h('small', {}, f.help) : null));
    }
    const close = (val) => { overlay.remove(); document.removeEventListener('keydown', onKey); resolve(val); };
    const onKey = (e) => { if (e.key === 'Escape') close(null); };
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const out = {};
      for (const [k, el] of Object.entries(inputs)) out[k] = el.type === 'checkbox' ? el.checked : el.value;
      close(out);
    });
    const overlay = h('div', { class: 'modal-overlay', onmousedown: (e) => { if (e.target === overlay) close(null); } },
      h('div', { class: 'modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
        h('div', { class: 'modal-head' }, h('h2', {}, title)),
        form,
        h('div', { class: 'modal-foot' },
          h('button', { type: 'button', class: 'btn ghost', onclick: () => close(null) }, 'Cancel'),
          h('button', { type: 'button', class: `btn ${danger ? 'danger' : 'primary'}`, onclick: () => form.requestSubmit() }, submit))));
    root.append(overlay);
    document.addEventListener('keydown', onKey);
    const first = form.querySelector('input,select');
    if (first) first.focus();
  });
}

export async function confirmDialog(title, message, submit = 'Confirm', danger = true) {
  const r = await formDialog({ title, message, submit, danger, fields: [] });
  return r !== null;
}

export function iconUrl(icon) {
  return icon ? '/images/icons/' + encodeURIComponent(icon) : '';
}

export function debounce(fn, ms) {
  let t;
  return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
}

// Small dropdown menu (same look as the canvas context menu).
// items: [{label, icon (element), fn, danger, disabled} | {sep:true} | {header}]
let openMenu = null;
export function closePopMenu() {
  if (openMenu) { openMenu.el.remove(); document.removeEventListener('pointerdown', openMenu.outside, true); document.removeEventListener('keydown', openMenu.key); openMenu = null; }
}
export function popMenu(anchor, items, { x, y } = {}) {
  closePopMenu();
  const menu = h('div', { class: 'ctx-menu', role: 'menu' });
  for (const it of items) {
    if (!it) continue;
    if (it.header) { menu.append(h('div', { class: 'ctx-head' }, it.header)); continue; }
    if (it.sep) { menu.append(h('div', { class: 'ctx-sep' })); continue; }
    menu.append(h('button', { class: `ctx-item ${it.danger ? 'danger' : ''}`, role: 'menuitem', disabled: it.disabled || undefined,
      onclick: () => { closePopMenu(); it.fn(); } }, it.icon || null, it.label));
  }
  document.body.append(menu);
  const r = menu.getBoundingClientRect();
  let left = x; let top = y;
  if (anchor) { const a = anchor.getBoundingClientRect(); left = a.right - r.width; top = a.bottom + 4; }
  menu.style.left = Math.max(8, Math.min(left, window.innerWidth - r.width - 8)) + 'px';
  menu.style.top = (top + r.height > window.innerHeight - 8 && anchor ? anchor.getBoundingClientRect().top - r.height - 4 : Math.min(top, window.innerHeight - r.height - 8)) + 'px';
  const outside = (e) => { if (!menu.contains(e.target) && e.target !== anchor && !(anchor && anchor.contains(e.target))) closePopMenu(); };
  const key = (e) => { if (e.key === 'Escape') closePopMenu(); };
  setTimeout(() => document.addEventListener('pointerdown', outside, true), 0);
  document.addEventListener('keydown', key);
  openMenu = { el: menu, outside, key };
  const first = menu.querySelector('.ctx-item:not([disabled])');
  if (first) first.focus();
}
