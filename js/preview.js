// Read-only topology thumbnail for the labs page, drawn from
// POST /api/labs/preview (nodes with interfaces, networks, lab info).
import { s } from './ui.js';
import { iconGroup, deviceGlyph, categoryOfGlyph, artImage } from './icons.js';

const N = 44; // node box in preview units

const vals = (o) => (Array.isArray(o) ? o : Object.values(o || {}));

export function previewStats(data) {
  const nodes = vals(data && data.nodes);
  const networks = vals(data && data.networks);
  const members = new Map();
  for (const n of nodes) {
    for (const i of vals(n.interfaces || n.ethernets)) {
      const id = Number(i.network_id || 0);
      if (id) members.set(id, (members.get(id) || 0) + 1);
    }
  }
  let links = 0;
  for (const net of networks) {
    const m = members.get(Number(net.id)) || 0;
    links += String(net.visibility) === '0' && m === 2 ? 1 : m;
  }
  return { nodes: nodes.length, networks: networks.filter((n) => String(n.visibility) !== '0').length, links };
}

export function renderPreview(data) {
  const nodes = vals(data && data.nodes).map((n) => ({ ...n, id: Number(n.id), x: Number(n.left) || 0, y: Number(n.top) || 0 }));
  const nets = new Map(vals(data && data.networks).map((n) => [Number(n.id), { ...n, id: Number(n.id), x: Number(n.left) || 0, y: Number(n.top) || 0, members: [] }]));
  for (const n of nodes) {
    for (const i of vals(n.interfaces || n.ethernets)) {
      const net = nets.get(Number(i.network_id || 0));
      if (net) net.members.push(n);
    }
  }
  const svg = s('svg', { class: 'topo-preview', role: 'img', 'aria-label': 'Topology preview', preserveAspectRatio: 'xMidYMid meet' });
  if (!nodes.length) return null;

  const c = (o) => ({ x: o.x + N / 2, y: o.y + N / 2 });
  const lines = s('g', { class: 'pv-links' });
  const netG = s('g', {});
  for (const net of nets.values()) {
    const hidden = String(net.visibility) === '0';
    if (hidden && net.members.length === 2) {
      const [a, b] = net.members.map(c);
      lines.append(s('line', { x1: a.x, y1: a.y, x2: b.x, y2: b.y }));
    } else if (net.members.length) {
      const p = c(net);
      for (const m of net.members) { const q = c(m); lines.append(s('line', { x1: p.x, y1: p.y, x2: q.x, y2: q.y, class: 'hub' })); }
      const r = N / 2.6;
      netG.append(s('g', { class: 'pv-net', transform: `translate(${p.x},${p.y})` }, s('circle', { r }), artImage('cloud', -r, -r, r * 2) || iconGroup('cloud', -11, -11, 22)));
    }
  }
  const nodeG = s('g', {});
  for (const n of nodes) {
    const glyph = deviceGlyph(n);
    const running = Number(n.status) === 2;
    const art = artImage(glyph, 0, 0, N);
    nodeG.append(s('g', { class: `pv-node cat-${categoryOfGlyph(glyph)} ${running ? 'running' : ''}${art ? ' has-art' : ''}`, transform: `translate(${n.x},${n.y})` },
      s('rect', { width: N, height: N, rx: 11 }),
      art || iconGroup(glyph, N / 2 - 13, N / 2 - 13, 26),
      s('text', { x: N / 2, y: N + 15, 'text-anchor': 'middle' }, n.name || ''),
      running ? s('circle', { class: 'pv-dot', cx: N - 3, cy: 3, r: 5 }) : null));
  }
  svg.append(lines, netG, nodeG);

  const xs = [...nodes, ...[...nets.values()].filter((n) => String(n.visibility) !== '0' && n.members.length)];
  const minX = Math.min(...xs.map((o) => o.x)) - 30;
  const minY = Math.min(...xs.map((o) => o.y)) - 24;
  const maxX = Math.max(...xs.map((o) => o.x + N)) + 30;
  const maxY = Math.max(...xs.map((o) => o.y + N)) + 34;
  svg.setAttribute('viewBox', `${minX} ${minY} ${Math.max(200, maxX - minX)} ${Math.max(140, maxY - minY)}`);
  return svg;
}
