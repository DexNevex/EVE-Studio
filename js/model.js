// Turns PNET's topology payload into nodes, networks and links for drawing.
//
// PNET wires every link through a "network". A point-to-point link is a hidden
// bridge network (visibility 0) with exactly two node interfaces on it. Visible
// networks (clouds, management bridges) are drawn as their own objects.

export const STATUS = {
  0: { key: 'stopped', label: 'Stopped' },
  1: { key: 'starting', label: 'Starting' },
  2: { key: 'running', label: 'Running' },
  3: { key: 'starting', label: 'Booting' },
  5: { key: 'starting', label: 'Starting' },
};

export function statusOf(code) {
  return STATUS[Number(code)] || { key: 'starting', label: 'Busy' };
}

function values(obj) {
  if (!obj) return [];
  return Array.isArray(obj) ? obj : Object.values(obj);
}

export function buildModel(topo) {
  const nodes = new Map();
  const networks = new Map();

  for (const n of values(topo.nodes)) {
    const ifaces = [];
    for (const [key, e] of Object.entries(n.ethernets || {})) {
      ifaces.push({ id: Number(e.id ?? key), name: e.name, network_id: Number(e.network_id || 0),
        quality: e.quality || {}, suspend: Number(e.suspend || 0), kind: 'ethernet' });
    }
    for (const [key, e] of Object.entries(n.serials || {})) {
      ifaces.push({ id: Number(e.id ?? key), name: e.name, network_id: 0,
        remote_id: Number(e.remote_id || 0), remote_if: e.remote_if, kind: 'serial' });
    }
    nodes.set(Number(n.id), {
      id: Number(n.id), name: n.name, type: n.type, template: n.template, image: n.image,
      icon: n.icon, left: Number(n.left) || 0, top: Number(n.top) || 0,
      status: Number(n.status || 0), cpu: n.cpu, ram: n.ram, ethernet: n.ethernet,
      console: n.console, port: n.port, raw: n, ifaces,
    });
  }

  for (const net of values(topo.networks)) {
    networks.set(Number(net.id), {
      id: Number(net.id), name: net.name, type: net.type, visible: String(net.visibility) !== '0',
      left: Number(net.left) || 0, top: Number(net.top) || 0, icon: net.icon, raw: net,
    });
  }

  // Group node interfaces by network.
  const members = new Map();
  for (const node of nodes.values()) {
    for (const i of node.ifaces) {
      if (i.kind !== 'ethernet' || !i.network_id) continue;
      if (!members.has(i.network_id)) members.set(i.network_id, []);
      members.get(i.network_id).push({ node, iface: i });
    }
  }

  const links = [];
  for (const [netId, ends] of members) {
    const net = networks.get(netId);
    if (!net) continue;
    if (!net.visible && ends.length === 2) {
      links.push({ id: `p2p-${netId}`, kind: 'p2p', network: net, a: ends[0], b: ends[1] });
    } else {
      // Visible network, or a hidden one with more than two members: hub links.
      net.visible = true;
      for (const end of ends) {
        links.push({ id: `net-${netId}-${end.node.id}-${end.iface.id}`, kind: 'net', network: net, a: end, b: null });
      }
    }
  }

  // Serial links are point-to-point without a network.
  const seenSerial = new Set();
  for (const node of nodes.values()) {
    for (const i of node.ifaces) {
      if (i.kind !== 'serial' || !i.remote_id) continue;
      const other = nodes.get(Number(i.remote_id));
      if (!other) continue;
      const key = [node.id, i.id, other.id, i.remote_if].join(':');
      const rev = [other.id, i.remote_if, node.id, i.id].join(':');
      if (seenSerial.has(rev)) continue;
      seenSerial.add(key);
      const oi = other.ifaces.find((x) => x.kind === 'serial' && x.id === Number(i.remote_if));
      links.push({ id: `ser-${key}`, kind: 'serial', network: null,
        a: { node, iface: i }, b: { node: other, iface: oi || { id: i.remote_if, name: 's' + i.remote_if } } });
    }
  }

  return { nodes, networks, links, info: topo.labinfo || {}, textObjects: values(topo.textObjects) };
}

export function freeInterfaces(node) {
  return node.ifaces
    .filter((i) => i.kind === 'ethernet' && !i.network_id)
    .sort((a, b) => String(a.name).localeCompare(String(b.name), undefined, { numeric: true }));
}

export function hasQuality(q) {
  if (!q) return false;
  return Object.values(q).some((v) => v !== '' && v !== null && v !== undefined && Number(v) !== 0);
}

// Text annotations: PNET stores them as base64 HTML. We read position and text.
export function parseTextObject(t) {
  let html = '';
  try { html = decodeURIComponent(escape(atob(t.data || ''))); } catch { try { html = atob(t.data || ''); } catch { html = ''; } }
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const div = doc.body.firstElementChild;
  const style = div ? div.getAttribute('style') || '' : '';
  const num = (re) => { const m = style.match(re); return m ? parseFloat(m[1]) : 0; };
  return {
    id: Number(t.id), name: t.name, type: t.type,
    text: (doc.body.textContent || '').trim(),
    left: num(/left:\s*(-?[\d.]+)px/), top: num(/top:\s*(-?[\d.]+)px/),
  };
}

export function buildTextData(text, left, top) {
  const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const html = `<div class="customShape customText context-menu" data-type="text" style="position:absolute;left:${Math.round(left)}px;top:${Math.round(top)}px;z-index:1001;"><p>${esc(text)}</p></div>`;
  return btoa(unescape(encodeURIComponent(html)));
}
