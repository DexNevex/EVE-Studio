// EVE-NG adapter. EVE's REST API puts the lab path in the URL
// (/api/labs/<folder>/<lab>.unl/nodes/...) and has no server-side "lab
// session" like PNET. Studio's views speak PNET's session model, so this file
// maps it: a "session" here is the lab path, and the open lab is remembered
// per browser (EVE's own /api/auth "lab" field is the fallback).
//
// Works with EVE-NG Community 5/6 and Pro. Pro-only features (link
// conditioning, link up/down, packet flow) are switched off.

const LAB_KEY = 'studio-eve-lab';
const enc = (p) => String(p || '').split('/').map(encodeURIComponent).join('/');
const vals = (o) => (Array.isArray(o) ? o : Object.values(o || {}));

function storedLab() { try { return localStorage.getItem(LAB_KEY) || ''; } catch { return ''; } }
function storeLab(path) { try { if (path) localStorage.setItem(LAB_KEY, path); else localStorage.removeItem(LAB_KEY); } catch { /* private mode */ } }

export function makeEveApi({ request, get, ApiError, bridgeUp, bridgeSocket, consoleMode }) {
  const post = (path, body = {}) => request('POST', path, body);
  const put = (path, body = {}) => request('PUT', path, body);
  const del = (path) => request('DELETE', path);
  let tenant = 0;

  const current = () => storedLab();
  const labUrl = (path, rest = '') => {
    const p = path || current();
    if (!p) throw new ApiError('No lab is open', 0, null);
    return '/api/labs' + enc(p) + rest;
  };

  // EVE keys interfaces by id, as an array or an object; PNET's model wants
  // { id: { id, name, network_id } }.
  const keyed = (list) => {
    const out = {};
    if (Array.isArray(list)) list.forEach((e, i) => { if (e) out[i] = { ...e, id: i }; });
    else for (const [k, e] of Object.entries(list || {})) out[k] = { ...e, id: Number(k) };
    return out;
  };

  async function nodesOf(path) {
    return (await get(labUrl(path, '/nodes'))).data || {};
  }

  // Nodes, networks and text objects in PNET's topology shape, with each
  // node's interfaces (one request per node; EVE has no bulk call).
  let lastNodes = {};
  async function topologyOf(path, withText) {
    const [info, nodes, nets, texts] = await Promise.all([
      get(labUrl(path)).then((r) => r.data || {}),
      nodesOf(path),
      get(labUrl(path, '/networks')).then((r) => r.data || {}),
      withText ? get(labUrl(path, '/textobjects')).then((r) => r.data || {}).catch(() => ({})) : {},
    ]);
    await Promise.all(Object.values(nodes).map(async (n) => {
      try {
        const d = (await get(labUrl(path, `/nodes/${n.id}/interfaces`))).data || {};
        n.ethernets = keyed(d.ethernet);
        const ser = keyed(d.serial);
        if (Object.keys(ser).length) n.serials = ser;
      } catch { n.ethernets = {}; }
    }));
    return { labinfo: { ...info, path: path || current() }, nodes, networks: nets, textObjects: texts };
  }

  async function sessionRow(path) {
    const nodes = vals(await nodesOf(path));
    let name = path.split('/').pop().replace(/\.unl$/, '');
    try { name = ((await get(labUrl(path))).data || {}).name || name; } catch { /* keep the file name */ }
    return {
      session: path, path, name, can_manage: true,
      nodes_total: nodes.length,
      nodes_running: nodes.filter((n) => Number(n.status) >= 2).length,
    };
  }

  return {
    linkwatchAvailable: false,
    healthAvailable: false,
    qualityAvailable: false,
    suspendAvailable: false,

    auth: async () => {
      const d = (await get('/api/auth')).data || {};
      tenant = Number(d.tenant) || 0;
      if (!storedLab() && d.lab) storeLab(d.lab);
      return { ...d, lab: storedLab() };
    },
    sysmon: () => get('/api/status').then((r) => {
      const d = r.data || {};
      return { cpu: Number(d.cpu), mem: Number(d.mem), disk: Number(d.disk) };
    }),
    login: async (username, password, html5) => {
      let r;
      try {
        r = await fetch('/api/auth/login', { method: 'POST', credentials: 'same-origin', cache: 'no-store',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username, password, html5: html5 ? '1' : '0' }) });
      } catch { throw new ApiError('Cannot reach the EVE-NG server', 0, null); }
      let j = {};
      try { j = await r.json(); } catch { /* not JSON */ }
      if (r.status === 200 && j.status === 'success') return j;
      throw new ApiError(j.message || 'Wrong username or password.', r.status, j);
    },
    logout: () => { storeLab(''); return get('/api/auth/logout'); },
    version: () => get('/api/status').then((r) => ({ version: (r.data || {}).version })).catch(() => ({})),

    // Folders and labs
    folder: (path) => get('/api/folders' + enc(path === '/' ? '/' : path + '/')).then((r) => r.data),
    addFolder: (path, name) => post('/api/folders', { path, name }),
    moveFolder: (path, new_path) => put('/api/folders' + enc(path), { path: new_path }),
    deleteFolder: (path) => del('/api/folders' + enc(path)),
    createLab: (path, name) => post('/api/labs', { path, name, author: '', description: '', version: '1', body: '' }),
    cloneLab: (source, name) => post('/api/labs', { source, name }),
    renameLab: (path, name) => put(labUrl(path), { name }),
    moveLab: (path, new_path) => put(labUrl(path, '/move'), { path: new_path }),
    deleteLab: (path) => del(labUrl(path)),
    labInfo: (path) => get(labUrl(path)).then((r) => r.data),
    labPreview: (path) => topologyOf(path, false),

    // Sessions: just the lab this browser has open.
    sessions: async () => {
      const p = current();
      if (!p) return [];
      try { return [await sessionRow(p)]; } catch (e) { if (e.status === 404) storeLab(''); return []; }
    },
    openLab: async (path) => { await get(labUrl(path)); storeLab(path); },
    joinLab: async (path) => { await get(labUrl(path)); storeLab(path); },
    leaveLab: async () => { storeLab(''); },
    stopLab: (path) => get(labUrl(path, '/nodes/stop')),
    destroyLab: async (path) => {
      try { await get(labUrl(path, '/nodes/stop')); } catch { /* already stopped */ }
      await get(labUrl(path, '/nodes/wipe'));
      if (path === current()) storeLab('');
    },

    // Current lab
    topology: async () => {
      const t = await topologyOf(current(), true);
      lastNodes = t.nodes;
      return t;
    },
    nodeStatus: async () => {
      const out = {};
      for (const n of vals(await nodesOf())) out[n.id] = Number(n.status) || 0;
      return out;
    },

    startNode: (id) => get(labUrl('', `/nodes/${id}/start`)),
    stopNode: (id) => get(labUrl('', `/nodes/${id}/stop`)),
    wipeNode: (id) => get(labUrl('', `/nodes/${id}/wipe`)),
    exportNode: (id) => put(labUrl('', `/nodes/${id}/export`), {}),
    deleteNode: (id) => del(labUrl('', `/nodes/${id}`)),
    addNode: (params) => post(labUrl('', '/nodes'), params),
    editNode: ({ id, ...rest }) => put(labUrl('', `/nodes/${id}`), { id, ...rest }),

    addNetwork: (params) => post(labUrl('', '/networks'), { count: 1, visibility: 1, postfix: 0, ...params }),
    editNetwork: ({ id, ...rest }) => put(labUrl('', `/networks/${id}`), { id, ...rest }),
    deleteNetwork: (id) => del(labUrl('', `/networks/${id}`)),
    attachInterface: (node_id, iface, network_id) =>
      put(labUrl('', `/nodes/${node_id}/interfaces`), { [iface]: network_id === '' ? '' : Number(network_id) }),

    // EVE has no point-to-point call: serial links name the far end;
    // Ethernet links get a hidden bridge with both interfaces on it.
    connect: async (src_id, src_if, dest_id, dest_if) => {
      const sn = lastNodes[src_id];
      if (sn && sn.serials && sn.serials[src_if]) {
        return put(labUrl('', `/nodes/${src_id}/interfaces`), { [src_if]: `${dest_id}:${dest_if}` });
      }
      const a = lastNodes[src_id] || {}; const b = lastNodes[dest_id] || {};
      const r = await post(labUrl('', '/networks'), {
        count: 1, name: 'Net', type: 'bridge', visibility: 0, postfix: 0,
        left: Math.round(((Number(a.left) || 0) + (Number(b.left) || 0)) / 2),
        top: Math.round(((Number(a.top) || 0) + (Number(b.top) || 0)) / 2),
      });
      const net = Number(r.data && r.data.id);
      if (!net) throw new ApiError('EVE-NG did not create the link network', 0, r);
      try {
        await put(labUrl('', `/nodes/${src_id}/interfaces`), { [src_if]: net });
        await put(labUrl('', `/nodes/${dest_id}/interfaces`), { [dest_if]: net });
      } catch (e) {
        try { await del(labUrl('', `/networks/${net}`)); } catch { /* best effort */ }
        throw e;
      }
      return r;
    },

    setQuality: async () => { throw new ApiError('Link conditioning needs EVE-NG Pro', 0, null); },
    setSuspend: async () => { throw new ApiError('Link up/down needs EVE-NG Pro', 0, null); },
    // Community EVE captures through the client pack: a capture:// link that
    // opens Wireshark on the user's own computer.
    captureLink: (node_id, interface_id) => `capture://${location.hostname}/vunl${tenant}_${node_id}_${interface_id}`,
    startCapture: async () => { throw new ApiError('Use the capture link', 0, null); },

    addText: (params) => post(labUrl('', '/textobjects'), params),
    editText: ({ id, ...rest }) => put(labUrl('', `/textobjects/${id}`), { id, ...rest }),
    deleteText: (id) => del(labUrl('', `/textobjects/${id}`)),

    // HTML5 consoles: each node carries its Guacamole link when the user
    // signed in with "HTML5 console".
    consoleUrl: async (nodeId) => {
      const n = (await get(labUrl('', `/nodes/${nodeId}`))).data || {};
      const u = String(n.url || '');
      if (u.startsWith('/html5/')) return u;
      throw new ApiError('EVE-NG gave a native console link. Sign out and sign in again with "In the browser (HTML5)".', 0, n);
    },
    consoleToken: async () => { throw new ApiError('Not used on EVE-NG', 0, null); },
    // Text consoles through Studio's bridge, which checks the node with
    // EVE's API using this browser's session.
    textConsoleAvailable: async () => consoleMode() === 'text' && bridgeUp(),
    consoleSocket: async (nodeId, cols, rows) => bridgeSocket({ node: nodeId, lab: current(), cols, rows }),
  };
}
