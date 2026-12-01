// Packet details window ("PDU information"): an OSI-layer view and header
// fields for one packet the Network Watcher sampled on a link. The watcher
// decodes up to 400 bytes of one packet per link, protocol and direction
// each second, so this shows a real packet, not a made-up one.
import { h } from './ui.js';
import { icon } from './icons.js';

const UDP_SERVICES = new Set(['DNS', 'mDNS', 'LLMNR', 'DHCP', 'DHCPv6', 'TFTP', 'NTP', 'SNMP', 'SNMP trap', 'Syslog', 'RIP', 'RIPng',
  'HSRP', 'GLBP', 'BFD', 'BFD echo', 'VXLAN', 'IKE', 'IPsec NAT-T', 'RADIUS', 'LISP', 'L2TP', 'NetFlow', 'IPFIX', 'SSDP', 'GTP-C',
  'GTP-U', 'CAPWAP', 'LSP ping', 'NetBIOS']);
const TCP_SERVICES = new Set(['FTP', 'SSH', 'Telnet', 'SMTP', 'TACACS+', 'HTTP', 'HTTPS', 'BGP', 'LDAP', 'LDAPS', 'SMB', 'MSDP', 'LDP',
  'NETCONF', 'PPTP', 'RDP', 'PCEP', 'Kerberos', 'SIP']);

// What the device is doing, in plain words, for the common lab protocols.
function explain(p, kind, s, from, to) {
  const k = (kind || '').toLowerCase();
  const dst = s.dst_ip || to;
  switch (p) {
    case 'ICMP': case 'ICMPv6':
      if (k === 'echo request') return `${from} sends a ping (ICMP echo request) toward ${dst} and waits for an echo reply.`;
      if (k === 'echo reply') return `${from} answers a ping with an ICMP echo reply to ${dst}.`;
      if (k === 'unreachable') return `A device could not deliver a packet and tells the sender ${dst} that the destination is unreachable.`;
      if (k === 'time exceeded') return 'A packet\'s TTL reached zero on the way. Traceroute relies on these messages to discover each hop.';
      if (k === 'redirect') return 'A router tells the sender there is a better next hop for this destination.';
      if (['ns', 'na', 'rs', 'ra'].includes(k)) return 'IPv6 Neighbor Discovery: devices find neighbors\' MAC addresses and routers on the link (IPv6\'s replacement for ARP).';
      return 'ICMP carries error and diagnostic messages for IP.';
    case 'ARP':
      if (k === 'request') return `${from} broadcasts to everyone on the segment: "Who has ${s.arp_target_ip || '?'}? Tell ${s.arp_sender_ip || '?'}."`;
      if (k === 'reply') return `${from} replies directly: "${s.arp_sender_ip || '?'} is at ${s.arp_sender_mac || '?'}." The asker caches this in its ARP table.`;
      return 'ARP maps an IPv4 address to a MAC address on the local segment.';
    case 'STP': case 'RSTP': case 'MSTP': case 'PVST+': case 'Rapid PVST+':
      if (k === 'tcn') return 'A switch reports a topology change so the others age out their MAC tables quickly.';
      if (k === 'tc') return 'This BPDU carries the Topology Change flag: switches flush learned MAC addresses after a link change.';
      return `${from} sends a spanning-tree BPDU (every 2 seconds by default). Switches use them to elect a root bridge and block ports that would form a loop.`;
    case 'CDP': return `${from} announces itself to its directly connected neighbor (every 60 seconds by default): name, platform, port and addresses. See it with "show cdp neighbors".`;
    case 'LLDP': return `${from} advertises its identity to the directly connected neighbor using the vendor-neutral LLDP. See it with "show lldp neighbors".`;
    case 'DTP': return 'Dynamic Trunking Protocol: the switch negotiates whether this port becomes a trunk.';
    case 'VTP': return 'VLAN Trunking Protocol: switches share the VLAN database over trunks.';
    case 'LACP': return 'LACP negotiates which links join an EtherChannel bundle.';
    case 'OSPF':
      if (k === 'hello') return `${from} sends an OSPF Hello (every 10 seconds on Ethernet) to discover neighbors and keep adjacencies up. Hellos go to 224.0.0.5.`;
      if (k === 'dbd') return 'Database Description: two routers forming an adjacency compare summaries of their link-state databases.';
      if (k === 'lsr') return 'Link-State Request: the router asks its neighbor for LSAs it is missing.';
      if (k === 'lsu') return 'Link-State Update: carries LSAs, the topology information every OSPF router uses to compute routes.';
      if (k === 'lsack') return 'Link-State Acknowledgment: confirms LSAs were received.';
      return 'OSPF is a link-state routing protocol.';
    case 'EIGRP':
      if (k === 'hello') return `${from} sends an EIGRP Hello (every 5 seconds on Ethernet) to find and keep neighbors. Hellos go to 224.0.0.10.`;
      if (k === 'update') return 'EIGRP Update: carries route information to neighbors.';
      if (k === 'query') return 'EIGRP Query: the router lost a route and asks neighbors for an alternative.';
      if (k === 'reply') return 'EIGRP Reply: answers a query.';
      if (k === 'ack') return 'EIGRP Ack: acknowledges a reliable packet.';
      return 'EIGRP is Cisco\'s advanced distance-vector routing protocol.';
    case 'BGP':
      if (k === 'open') return 'BGP OPEN: the two peers start a session and exchange their AS number, hold time and router ID.';
      if (k === 'keepalive') return 'BGP KEEPALIVE: keeps the session up (every 60 seconds by default).';
      if (k === 'update') return 'BGP UPDATE: advertises or withdraws routes.';
      if (k === 'notification') return 'BGP NOTIFICATION: an error closed the session.';
      if (k === 'syn' || k === 'syn-ack') return 'The peers set up the TCP connection on port 179 that BGP runs over.';
      return 'BGP exchanges routes between autonomous systems over TCP port 179.';
    case 'RIP': return 'RIP shares its routing table with neighbors every 30 seconds.';
    case 'HSRP': return 'HSRP routers elect which one answers for the shared virtual gateway address.';
    case 'DHCP':
      if (k) return `DHCP ${kind}: part of Discover, Offer, Request, Ack, the four steps a host takes to get an IP address.`;
      return 'DHCP hands out IP addresses to hosts.';
    case 'DNS': return k === 'response' ? 'A DNS server answers a name lookup.' : 'A host asks a DNS server to resolve a name.';
    case 'SSH': return 'An encrypted remote management session (TCP 22).';
    case 'Telnet': return 'An unencrypted remote terminal session (TCP 23).';
    default:
      if (k === 'syn') return 'TCP SYN: the first step of the three-way handshake that opens a connection.';
      if (k === 'syn-ack') return 'TCP SYN-ACK: the server accepts the connection (step two of the handshake).';
      if (k === 'fin') return 'TCP FIN: one side is closing the connection.';
      if (k === 'rst') return 'TCP RST: the connection was refused or aborted.';
      return null;
  }
}

function parse(summary) {
  const sum = summary || '';
  const vlan = (sum.match(/^vlan([\d.]+) /) || [])[1];
  const isl = (sum.match(/^ISL vlan(\d+) /) || [])[1];
  const size = (sum.match(/(\d+)B$/) || [])[1];
  const ports = sum.match(/:(\d+) > .*:(\d+) /);
  return { vlan: vlan || isl, isl: !!isl, size: size ? Number(size) : null, sport: ports && ports[1], dport: ports && ports[2] };
}

function layers(info) {
  const s = info.sample || {};
  const p = s.protocol || info.label;
  const kind = s.kind || '';
  const x = parse(info.summary);
  const isIp = !!s.src_ip;
  const isArp = p === 'ARP';
  const ported = isIp && !!x.sport;
  const transport = ported ? (p === 'TCP' || TCP_SERVICES.has(p) || /^(syn|syn-ack|fin|rst)$/i.test(kind) ? 'TCP'
    : p === 'UDP' || UDP_SERVICES.has(p) ? 'UDP' : 'TCP/UDP') : null;
  const appName = ported && p !== 'TCP' && p !== 'UDP' ? p : null;
  const l3payload = isIp && !ported ? p : null;
  const l2only = !isIp && !isArp;

  const L = [];
  L.push({ n: 7, name: 'Application', on: !!appName,
    text: appName ? `${appName}${kind ? ' ' + kind : ''}` : '' });
  L.push({ n: 4, name: 'Transport', on: !!transport,
    text: transport ? `${transport} source port ${x.sport} → destination port ${x.dport}${transport === 'TCP' && /^(syn|syn-ack|fin|rst)$/i.test(kind) ? ` · ${kind.toUpperCase()}` : ''}` : '' });
  L.push({ n: 3, name: 'Network', on: isIp || isArp,
    text: isIp ? `IPv${s.ip_version || 4} ${s.src_ip} → ${s.dst_ip}${l3payload ? ` · ${l3payload}${kind ? ' ' + kind : ''}` : ''}`
      : isArp ? `ARP ${kind || ''} · sender ${s.arp_sender_ip || '?'} → target ${s.arp_target_ip || '?'}` : '' });
  L.push({ n: 2, name: 'Data link', on: true,
    text: `${l2only ? (x.isl ? 'ISL / ' : '') + '802.3 / Ethernet' : 'Ethernet II'} ${s.src_mac || '?'} → ${s.dst_mac || '?'}${x.vlan ? ` · 802.1Q VLAN ${x.vlan}` : ''}${l2only ? ` · ${p}${kind ? ' ' + kind : ''}` : ''}` });
  L.push({ n: 1, name: 'Physical', on: true,
    text: `Leaves ${info.from.name}${info.from.iface ? ' ' + info.from.iface : ''}, arrives at ${info.to.name}${info.to.iface ? ' ' + info.to.iface : ''}${x.size ? ` · ${x.size} bytes on the wire` : ''}` });
  return { L, x, s, p, kind, transport, appName };
}

function fields(info) {
  const { x, s, p, kind, transport, appName } = layers(info);
  const groups = [];
  const eth = [['Destination MAC', s.dst_mac || '—', s.dst_mac === 'ff:ff:ff:ff:ff:ff' ? 'broadcast' : /^01:/.test(s.dst_mac || '') ? 'multicast' : ''],
    ['Source MAC', s.src_mac || '—', '']];
  if (x.vlan) eth.push(['802.1Q VLAN', x.vlan, x.isl ? 'ISL encapsulation' : '']);
  eth.push(['Type', s.src_ip ? (s.ip_version === 6 ? '0x86DD (IPv6)' : '0x0800 (IPv4)') : p === 'ARP' ? '0x0806 (ARP)' : p, '']);
  groups.push({ title: 'Ethernet', rows: eth });
  if (p === 'ARP') {
    groups.push({ title: 'ARP', rows: [['Operation', kind || '—', ''], ['Sender MAC', s.arp_sender_mac || '—', ''], ['Sender IP', s.arp_sender_ip || '—', ''],
      ['Target MAC', s.arp_target_mac || '—', s.arp_target_mac === '00:00:00:00:00:00' ? 'unknown yet' : ''], ['Target IP', s.arp_target_ip || '—', '']] });
  }
  if (s.src_ip) {
    groups.push({ title: `IPv${s.ip_version || 4}`, rows: [['Source IP', s.src_ip, ''], ['Destination IP', s.dst_ip, /^22[4-9]\.|^23\d\.|^ff/i.test(s.dst_ip) ? 'multicast' : /\.255$/.test(s.dst_ip) ? 'broadcast' : ''],
      ['Protocol', transport || p, '']] });
  }
  if (transport) {
    groups.push({ title: transport, rows: [['Source port', x.sport, ''], ['Destination port', x.dport, appName ? appName : ''],
      ...(transport === 'TCP' && /^(syn|syn-ack|fin|rst)$/i.test(kind) ? [['Flags', kind.toUpperCase(), '']] : [])] });
  }
  const msgProto = appName || (s.src_ip && !transport ? p : !s.src_ip && p !== 'ARP' ? p : null);
  if (msgProto) groups.push({ title: msgProto, rows: [['Message', kind || '—', '']] });
  return groups;
}

export class PduWindow {
  constructor(wrap) {
    this.wrap = wrap;
    this.tab = 'osi';
    this.el = null;
  }

  show(info) {
    this.info = info;
    if (!this.el) this._build();
    this._render();
  }

  close() {
    if (this.el) this.el.remove();
    this.el = null;
  }

  _build() {
    this.titleEl = h('strong', {});
    const head = h('div', { class: 'flow-head' }, icon('flow', { size: 16 }), this.titleEl, h('span', { class: 'spacer' }),
      h('button', { class: 'icon-btn', title: 'Close', onclick: () => this.close() }, icon('close', { size: 14 })));
    this.bodyEl = h('div', { class: 'pdu-body' });
    this.el = h('section', { class: 'flow-win pdu-win', role: 'dialog', 'aria-label': 'Packet details' }, head, this.bodyEl);
    this.wrap.append(this.el);
    // Drag by the header, same as the packet flow window.
    head.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || e.target.closest('button')) return;
      e.preventDefault();
      const box = this.el.getBoundingClientRect(); const host = this.wrap.getBoundingClientRect();
      const ox = e.clientX - box.left; const oy = e.clientY - box.top;
      const move = (ev) => Object.assign(this.el.style, {
        left: Math.max(0, Math.min(host.width - box.width, ev.clientX - host.left - ox)) + 'px',
        top: Math.max(0, Math.min(host.height - 40, ev.clientY - host.top - oy)) + 'px', right: 'auto' });
      const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
      window.addEventListener('pointermove', move); window.addEventListener('pointerup', up);
    });
  }

  _render() {
    const info = this.info;
    const s = info.sample;
    this.titleEl.textContent = 'Packet details';
    const tabs = h('div', { class: 'seg pdu-tabs', role: 'tablist' },
      ...[['osi', 'OSI model'], ['fields', 'Headers']].map(([id, label]) => h('button', { class: this.tab === id ? 'on' : '', role: 'tab',
        'aria-selected': String(this.tab === id), onclick: () => { this.tab = id; this._render(); } }, label)));
    const top = h('div', { class: 'pdu-top' },
      h('span', { class: 'tag', style: `--c:${info.color}` }, (s && s.protocol) || info.label),
      h('div', {},
        h('div', { class: 'pdu-path' }, `${info.from.name} ${info.from.iface || ''}`, h('span', { class: 'muted' }, ' → '), `${info.to.name} ${info.to.iface || ''}`),
        h('div', { class: 'muted small' }, new Date(info.ts * 1000).toLocaleTimeString([], { hour12: false }), ' · ', info.summary || '')));
    const parts = [top];
    if (!s) {
      parts.push(h('p', { class: 'muted small pad-x' }, 'This server did not send decoded packet fields, only the summary above.'));
      this.bodyEl.replaceChildren(...parts);
      return;
    }
    parts.push(tabs);
    if (this.tab === 'osi') {
      const { L, p, kind } = layers(info);
      parts.push(h('ol', { class: 'osi' }, ...L.map((l) => h('li', { class: l.on ? 'on' : 'off' },
        h('span', { class: 'osi-n' }, `L${l.n}`),
        h('div', {}, h('div', { class: 'osi-name' }, l.name), h('div', { class: 'osi-text' }, l.on ? l.text : 'Not used by this packet'))))));
      const why = explain(p, kind, s, info.from.name, info.to.name);
      if (why) parts.push(h('div', { class: 'pdu-why' }, h('div', { class: 'flow-sub inline' }, 'What is happening'), h('p', {}, why)));
    } else {
      parts.push(...fields(info).map((g) => h('div', { class: 'pdu-group' },
        h('div', { class: 'pdu-group-title' }, g.title),
        h('table', {}, ...g.rows.map(([k, v, note]) => h('tr', {}, h('th', {}, k), h('td', {}, String(v), note ? h('span', { class: 'note' }, note) : null)))))));
    }
    parts.push(h('p', { class: 'pdu-foot muted' }, 'A real packet captured on this link. The watcher keeps one packet per protocol and direction each second.'));
    this.bodyEl.replaceChildren(...parts);
  }
}
