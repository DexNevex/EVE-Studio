// Running labs: every open lab session on the server, with quick actions.
import { api } from './api.js';
import { ISEVE } from './flavor.js';
import { h, toast, errorText, confirmDialog } from './ui.js';
import { setCrumbs, setTopActions } from './app.js';
import { icon } from './icons.js';

const labName = (p) => String(p || '').split('/').pop().replace(/\.unl$/, '');

export async function renderRunning(root) {
  let destroyed = false;
  let last = '';
  setCrumbs([{ label: ISEVE ? 'Open lab' : 'Running labs' }]);
  setTopActions([]);
  const list = h('div', { class: 'run-list' });
  root.append(h('div', { class: 'labs-page' },
    h('header', { class: 'page-card page-head' },
      h('div', { class: 'page-title' }, h('h1', {}, ISEVE ? 'Open lab' : 'Running labs'), h('span', { class: 'muted' }, ISEVE ? 'The lab open in this browser' : 'Open lab sessions on this server')),
      h('div', { class: 'page-actions' }, h('button', { class: 'btn ghost', onclick: () => load(true) }, icon('refresh', { size: 15 }), 'Refresh'))),
    h('section', { class: 'page-card run-card' }, list)));

  async function load(force) {
    let s;
    try { s = await api.sessions(); } catch (e) { list.replaceChildren(h('div', { class: 'empty-state small' }, h('p', {}, errorText(e)))); return; }
    if (destroyed) return;
    const key = JSON.stringify(s || []);
    if (key === last && !force) return;
    last = key;
    const rows = (s || []).slice().sort((a, b) => Number(b.nodes_running || 0) - Number(a.nodes_running || 0));
    if (!rows.length) {
      list.replaceChildren(h('div', { class: 'empty-state small' }, h('span', { class: 'big-ico' }, icon('play', { size: 30 })),
        h('h3', {}, 'No labs are open'), h('p', { class: 'muted' }, 'Open a lab from the Labs page to start working on it.'),
        h('a', { class: 'btn primary', href: '#/' }, 'Go to labs')));
      return;
    }
    list.replaceChildren(...rows.map((x) => {
      const running = Number(x.nodes_running || 0); const total = Number(x.nodes_total || 0);
      const pct = total ? Math.round((running / total) * 100) : 0;
      const mine = x.can_manage !== false;
      return h('div', { class: 'run-row' },
        h('span', { class: `item-icon lab-ico ${running ? 'running' : 'open'}` }, icon('layers', { size: 18 })),
        h('div', { class: 'name-stack' }, h('span', { class: 'item-name' }, x.name || labName(x.path)), h('span', { class: 'item-path' }, x.path || ''),
          x.username || x.owner ? h('span', { class: 'muted small' }, 'Opened by ' + (x.username || x.owner)) : null),
        h('div', { class: 'run-meter', title: `${running} of ${total} nodes running` },
          h('div', { class: 'meter' }, h('i', { style: `width:${pct}%` })), h('span', {}, `${running} / ${total} running`)),
        h('div', { class: 'row-actions' },
          h('button', { class: 'btn primary sm', disabled: !mine || undefined, onclick: () => join(x) }, 'Join'),
          running ? h('button', { class: 'btn ghost sm', disabled: !mine || undefined, onclick: () => act(() => api.stopLab(x.session), 'Stopping all nodes') }, icon('stop', { size: 13 }), 'Stop all') : null,
          h('button', { class: 'btn ghost sm', disabled: !mine || undefined, onclick: () => close(x) }, icon('power', { size: 13 }), 'Close & wipe')));
    }));
  }

  async function join(x) {
    try { await api.joinLab(x.session); location.hash = '#/lab'; } catch (e) { toast(errorText(e), 'error'); }
  }
  async function act(fn, msg) {
    try { await fn(); toast(msg, 'success'); } catch (e) { toast(errorText(e), 'error'); }
    load(true);
  }
  async function close(x) {
    const ok = await confirmDialog('Close and wipe lab?', `This stops every node in "${x.name || labName(x.path)}", wipes their running state and closes the session. Saved startup configs and the lab file are kept.`, 'Close & wipe');
    if (ok) act(() => api.destroyLab(x.session), 'Lab closed');
  }

  await load(true);
  const timer = setInterval(() => { if (!document.hidden) load(); }, 5000);
  return { destroy() { destroyed = true; clearInterval(timer); } };
}
