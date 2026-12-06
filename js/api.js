// Thin client for the PNETLab engine API. Same-origin: the browser's PNET
// session cookie authenticates every call. Works with PNET v8 and PNETLab 4.x
// (IS4): the engine API is the same; sign-in, sessions, load and consoles differ.
import { IS4, ISEVE, PLATFORM } from './flavor.js';
import { makeEveApi } from './api-eve.js';

export class ApiError extends Error {
  constructor(message, status, body) {
    super(message);
    this.status = status;
    this.body = body;
  }
}

async function request(method, path, body) {
  const opts = {
    method,
    credentials: 'same-origin',
    headers: { 'X-Requested-With': 'XMLHttpRequest', Accept: 'application/json' },
    cache: 'no-store',
  };
  if (body !== undefined) {
    opts.headers['Content-Type'] = 'application/json';
    opts.body = JSON.stringify(body);
  }
  let res;
  try {
    res = await fetch(path, opts);
  } catch (e) {
    throw new ApiError(`Cannot reach the ${PLATFORM} server`, 0, null);
  }
  let json = null;
  try { json = await res.json(); } catch { /* non-JSON body */ }
  // EVE-NG answers 412 when nobody is signed in.
  if (res.status === 401 || (ISEVE && res.status === 412)) {
    window.dispatchEvent(new CustomEvent('studio:unauthorized'));
    throw new ApiError(`Your ${PLATFORM} session has ended. Sign in again.`, res.status, json);
  }
  if (!res.ok || (json && json.status === 'fail')) {
    const msg = (json && (json.message || json.error)) || `Request failed (${res.status})`;
    throw new ApiError(msg, res.status, json);
  }
  return json;
}

// PNETLab 4.x: Laravel pages need the XSRF-TOKEN cookie echoed in a header.
// Loading the sign-in page sets the cookie and also carries the version.
let page4 = null;
function loginPage4(fresh) {
  if (!page4 || fresh) {
    page4 = fetch('/store/public/auth/login/offline', { credentials: 'same-origin', cache: 'no-store' })
      .then((r) => r.text()).catch(() => '');
  }
  return page4;
}
function xsrf() {
  const m = document.cookie.match(/(?:^|;\s*)XSRF-TOKEN=([^;]+)/);
  return m ? decodeURIComponent(m[1]) : '';
}
async function laravel(path, body) {
  if (!xsrf()) await loginPage4(true);
  let r;
  try {
    r = await fetch(path, { method: 'POST', credentials: 'same-origin', cache: 'no-store',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'X-Requested-With': 'XMLHttpRequest', 'X-XSRF-TOKEN': xsrf() },
      body: JSON.stringify(body || {}) });
  } catch { throw new ApiError('Cannot reach the PNET server', 0, null); }
  let j = {};
  try { j = await r.json(); } catch { /* not JSON */ }
  if (r.status === 419) { page4 = null; throw new ApiError('The sign-in form expired. Try again.', 419, j); }
  return { status: r.status, body: j };
}

// 4.x topology nodes carry no interface list. Fastest source: the lab preview
// (one ~0.1 s call; 4.x writes session edits straight to the .unl). Its path
// comes from the session list. Fallback: one call per node (~1 s for 12 nodes,
// 4.x answers a user's requests one at a time).
const labPath4 = { session: 0, path: '' };
let session4 = 0; // current lab session, for the packet watcher
async function withInterfaces4(topo) {
  const nodes = Object.values(topo.nodes || {});
  const sid = Number(topo.labinfo && topo.labinfo.session) || 0;
  session4 = sid;
  try {
    if (sid && labPath4.session !== sid) {
      const r = await fetch('api/pnet4.php?action=sessions', { credentials: 'same-origin', cache: 'no-store' });
      const list = r.ok ? ((await r.json()).data || []) : [];
      const s = list.find((x) => Number(x.session) === sid);
      labPath4.session = sid; labPath4.path = s ? s.path : '';
    }
    if (sid && labPath4.path) {
      const pn = ((await post('/api/labs/preview', { path: labPath4.path })).data || {}).nodes || {};
      if (nodes.every((n) => pn[n.id] && pn[n.id].ethernets)) {
        for (const n of nodes) {
          n.ethernets = pn[n.id].ethernets;
          if (pn[n.id].serials) n.serials = pn[n.id].serials;
        }
        return topo;
      }
    }
  } catch { labPath4.session = 0; /* fall back below */ }
  await Promise.all(nodes.map(async (n) => {
    try {
      const r = await get('/api/labs/session/interfaces', { node_id: n.id });
      const d = r.data || {};
      n.ethernets = d.ethernet || {};
      if (d.serial && !Array.isArray(d.serial)) n.serials = d.serial;
    } catch { n.ethernets = n.ethernets || {}; }
  }));
  return topo;
}

// Studio's console bridge (EVE-NG / 4.x): text consoles instead of Guacamole,
// unless the user picked Guacamole in Settings. Checked once per page load.
let bridge = null;
export function consoleMode() { try { return localStorage.getItem('studio-console-mode') || 'text'; } catch { return 'text'; } }
export function setConsoleMode(m) { try { localStorage.setItem('studio-console-mode', m); } catch { /* storage off */ } }
function bridgeUp() {
  if (!bridge) {
    bridge = fetch('ws/health', { credentials: 'same-origin', cache: 'no-store' })
      .then((r) => r.ok).catch(() => false);
  }
  return bridge;
}
export function bridgeSocket(params) {
  const u = new URL('ws/console?' + new URLSearchParams(params), location.href);
  u.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
  u.hash = '';
  return u.toString();
}

const get = (path, params) => {
  const q = params ? '?' + new URLSearchParams(params).toString() : '';
  return request('GET', path + q);
};
const post = (path, body = {}) => request('POST', path, body);

export const api = {
  // Network Watcher (packet flow): per-link, per-protocol packet rates.
  // v8: /pnq-linkwatch.php. 4.x: the same contract through Studio's helper.
  linkwatchAvailable: true,
  qualityAvailable: true,
  suspendAvailable: true,
  linkwatchStart: (filters) => (IS4
    ? request('POST', `api/pnet4.php?action=lw_start&session=${session4}`, { filters })
    : request('POST', '/pnq-linkwatch.php', { action: 'start', filters })),
  linkwatchStop: () => (IS4
    ? request('POST', `api/pnet4.php?action=lw_stop&session=${session4}`, {})
    : request('POST', '/pnq-linkwatch.php', { action: 'stop' })),
  linkwatchPoll: () => (IS4
    ? request('GET', `api/pnet4.php?action=lw&session=${session4}`)
    : request('GET', '/pnq-linkwatch.php')),

  // Account and server
  auth: () => get('/api/auth').then((r) => r.data),
  sysmon: () => fetch(IS4 ? 'api/pnet4.php?action=sysmon' : '/pnq-sysmon.php', { credentials: 'same-origin', cache: 'no-store' }).then((r) => r.json()),

  // Own fetch: a wrong password must not look like an expired session.
  // 4.x only: the captcha image (an <img> tag) for the sign-in form.
  captcha: async () => {
    const r = await laravel('/captcha', { id: 'login_captcha' });
    if (!r.body || !r.body.result) throw new ApiError((r.body && r.body.message) || 'Captcha unavailable', r.status, r.body);
    const m = String(r.body.data && r.body.data.img || '').match(/src=["']?([^"' >]+)/);
    if (!m || !/^data:image\//.test(m[1])) throw new ApiError('Captcha unavailable', r.status, r.body);
    return m[1];
  },
  login: async (username, password, html5, captcha) => {
    if (IS4) {
      const r = await laravel('/store/public/auth/login/login',
        { username, password, html: String(html5 ? 1 : 0), captcha: { login_captcha: captcha || '' } });
      if (r.body && r.body.result) return r.body;
      throw new ApiError((r.body && r.body.message) || 'Wrong username or password.', r.status, r.body);
    }
    let r;
    try {
      r = await fetch('/api/auth', { method: 'POST', credentials: 'same-origin', cache: 'no-store',
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password, html5 }) });
    } catch { throw new ApiError('Cannot reach the PNET server', 0, null); }
    let j = {};
    try { j = await r.json(); } catch { /* not JSON */ }
    if (r.status === 200 && j.status === 'success') return j;
    throw new ApiError(j.message || 'Wrong username or password.', r.status, j);
  },
  logout: () => get('/api/auth/logout'),
  health: () => get('/api/health').then((r) => r.data),
  healthAvailable: !IS4,
  version: () => (IS4
    ? loginPage4().then((html) => { const m = html.match(/server\["version"\]\s*=\s*`([^`]*)`/); return m ? { version: m[1] } : {}; })
    : fetch('/login/version.php', { credentials: 'same-origin' }).then((r) => r.json()).catch(() => ({}))),

  // Labs and folders
  addFolder: (path, name) => post('/api/folders/add', { path, name }),
  moveFolder: (path, new_path) => post('/api/folders/edit', { path, new_path }),
  deleteFolder: (path) => post('/api/folders/delete', { path }),
  deleteLab: (path) => request('DELETE', '/api/labs', { path }),
  cloneLab: (source, name) => post('/api/labs', { source, name }),
  renameLab: (path, name) => post('/api/labs/edit', { path, data: { name } }),
  moveLab: (path, new_path) => post('/api/labs/move', { path, new_path }),
  labInfo: (path) => post('/api/labs/get', { path }).then((r) => r.data),
  labPreview: (path) => post('/api/labs/preview', { path }).then((r) => r.data),
  exportItems: (folder, paths) => {
    const body = { path: folder };
    paths.forEach((p, i) => { body[String(i)] = p; });
    return post('/api/export', body).then((r) => r.data);
  },
  importFile: (folder, file, onProgress) => new Promise((resolve, reject) => {
    const fd = new FormData();
    fd.append('path', folder);
    fd.append('file', file);
    const x = new XMLHttpRequest();
    x.open('POST', '/api/import', true);
    x.withCredentials = true;
    if (x.upload && onProgress) x.upload.onprogress = (e) => { if (e.lengthComputable) onProgress(e.loaded / e.total); };
    x.onload = () => {
      let j = {};
      try { j = JSON.parse(x.responseText); } catch { /* not JSON */ }
      if (x.status === 200 && (j.status === 'success' || j.code === 200)) resolve(j);
      else reject(new ApiError(j.message || `Import failed (${x.status})`, x.status, j));
    };
    x.onerror = () => reject(new ApiError('Cannot reach the PNET server', 0, null));
    x.send(fd);
  }),
  folder: (path) => get('/api/folders', { path }).then((r) => r.data),
  sessions: () => (IS4 ? get('api/pnet4.php', { action: 'sessions' }) : get('/status/api.php', { action: 'sessions' })).then((r) => r.data || []),
  createLab: (path, name) => post('/api/labs', { path, name, author: '', description: '', version: '1' }),
  openLab: (path) => post('/api/labs/session/factory/create', { path }),
  joinLab: (session) => post('/api/labs/session/factory/join', { lab_session: session }),
  leaveLab: () => post('/api/labs/session/factory/leave', {}),
  stopLab: (session) => post('/api/labs/session/factory/stopNodes', { lab_session: session }),
  destroyLab: (session) => post('/api/labs/session/factory/destroy', { lab_session: session }),

  // Current lab session
  topology: () => get('/api/labs/session/topology').then((r) => (IS4 ? withInterfaces4(r.data) : r.data)),
  nodeStatus: () => post('/api/labs/session/nodestatus', {}).then((r) => r.data || {}),
  templates: () => get('/api/list/templates/').then((r) => r.data || {}),
  template: (name) => get('/api/list/templates/' + encodeURIComponent(name)).then((r) => r.data),

  startNode: (id) => post('/api/labs/session/nodes/start', { id }),
  stopNode: (id) => post('/api/labs/session/nodes/stop', { id }),
  wipeNode: (id) => post('/api/labs/session/nodes/wipe', { id }),
  exportNode: (id) => post('/api/labs/session/nodes/export', { id }),
  deleteNode: (id) => post('/api/labs/session/nodes/delete', { id }),
  addNode: (params) => post('/api/labs/session/nodes/add', params),
  editNode: (params) => post('/api/labs/session/nodes/edit', params),

  networkTypes: () => get('/api/list/networks').then((r) => r.data || {}),
  addNetwork: (params) => post('/api/labs/session/networks/add', params),
  editNetwork: (params) => post('/api/labs/session/networks/edit', params),
  deleteNetwork: (id) => post('/api/labs/session/networks/delete', { id }),
  connect: (src_id, src_if, dest_id, dest_if) =>
    post('/api/labs/session/networks/p2p', { src_id, src_if, dest_id, dest_if }),
  attachInterface: (node_id, iface, network_id) =>
    post('/api/labs/session/interfaces/edit', { node_id, data: { [iface]: network_id } }),

  setQuality: (node_id, interface_id, q) =>
    post('/api/labs/session/interfaces/setquality', { node_id, interface_id, ...q }),
  setSuspend: (node_id, interface_id, status) =>
    post('/api/labs/session/interfaces/setSuspend', { node_id, interface_id, status }),
  // Both v8 and 4.x need the wiresharks record first (wireshark/add), then
  // /capture starts the container. 4.x refuses /capture without the record.
  startCapture: async (node_id, interface_id) => {
    try { await post('/api/labs/session/wireshark/add', { node_id, interface_id }); }
    catch (e) { if (e.status !== 400 && e.status !== 409) throw e; /* record already exists */ }
    return post('/api/labs/session/wireshark/capture', { node_id, interface_id });
  },

  addText: (params) => post('/api/labs/session/textobjects/add', params),
  editText: (params) => post('/api/labs/session/textobjects/edit', params),
  deleteText: (id) => post('/api/labs/session/textobjects/delete', { id }),

  // 4.x consoles run in Guacamole: returns its /html5/#/client/... URL.
  // index 1 = the node's primary console (telnet, VNC or RDP), 2 = secondary.
  consoleUrl: (nodeId, index = 1) => get('/api/labs/session/console_guac_link', { node_id: nodeId, index }).then((r) => {
    const u = String(r.data || '');
    if (!u.startsWith('/html5/')) throw new ApiError('PNET did not return a console link', 0, r);
    return u;
  }),
  // Text consoles: v8 has its own telnet bridge; 4.x uses Studio's.
  textConsoleAvailable: async () => (IS4 ? consoleMode() === 'text' && bridgeUp() : true),
  bridgeAvailable: () => (IS4 || ISEVE ? bridgeUp() : Promise.resolve(false)),
  consoleSocket: async (nodeId, cols, rows) => {
    if (IS4) return bridgeSocket({ node: nodeId, cols, rows });
    const token = await api.consoleToken(nodeId);
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${proto}//${location.host}/telnet/?${new URLSearchParams({ token, cols, rows, term: 'xterm-256color' })}`;
  },
  consoleToken: async (nodeId) => {
    const r = await fetch(`/console/token_mint.php?node=${encodeURIComponent(nodeId)}&type=telnet`,
      { credentials: 'same-origin', cache: 'no-store' });
    let j = null;
    try { j = await r.json(); } catch { /* ignore */ }
    if (!r.ok || !j || !j.token) throw new ApiError((j && j.error) || `Console token failed (${r.status})`, r.status, j);
    return j.token;
  },
};

if (ISEVE) Object.assign(api, makeEveApi({ request, get, ApiError, bridgeUp, bridgeSocket, consoleMode }));
