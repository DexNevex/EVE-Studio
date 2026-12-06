// PNET Studio icon set: original 24x24 line icons, drawn for this project.
// Each icon is a list of SVG child elements; strokes use currentColor.
import { s } from './ui.js';

const P = (d) => ['path', { d }];
const C = (cx, cy, r) => ['circle', { cx, cy, r }];
const R = (x, y, w, h, rx = 2) => ['rect', { x, y, width: w, height: h, rx }];
const L = (x1, y1, x2, y2) => ['line', { x1, y1, x2, y2 }];

export const ICONS = {
  // ---- devices ----
  router: [C(12, 12, 9), P('M12 6.5v4M10.3 8.2 12 6.5l1.7 1.7'), P('M12 17.5v-4M10.3 15.8 12 17.5l1.7-1.7'),
    P('M6.5 12h4M8.2 10.3 6.5 12l1.7 1.7'), P('M17.5 12h-4M15.8 10.3 17.5 12l-1.7 1.7')],
  switch: [R(2.5, 6, 19, 12, 2.5), P('M6 10.2h11M14.5 8 17 10.2l-2.5 2.2'), P('M18 13.8H7M9.5 11.6 7 13.8l2.5 2.2')],
  l3switch: [R(2.5, 6, 19, 12, 2.5), P('M6 10.2h11M14.5 8 17 10.2l-2.5 2.2'), P('M18 13.8H7M9.5 11.6 7 13.8l2.5 2.2'), C(19.5, 5, 2.2)],
  firewall: [R(3, 4, 18, 16, 2), L(3, 9.3, 21, 9.3), L(3, 14.6, 21, 14.6), L(9, 4, 9, 9.3), L(15, 4, 15, 9.3),
    L(12, 9.3, 12, 14.6), L(6, 9.3, 6, 14.6), L(18, 9.3, 18, 14.6), L(9, 14.6, 9, 20), L(15, 14.6, 15, 20)],
  server: [R(4, 3, 16, 7.5, 2), R(4, 13.5, 16, 7.5, 2), L(7.5, 6.75, 7.6, 6.75), L(7.5, 17.25, 7.6, 17.25), L(11, 6.75, 16.5, 6.75), L(11, 17.25, 16.5, 17.25)],
  pc: [R(3, 4, 18, 12, 2), L(9, 20, 15, 20), L(12, 16, 12, 20)],
  cloud: [P('M7 18.5h10.5a4 4 0 0 0 .6-7.96A6 6 0 0 0 6.6 9.1 4.75 4.75 0 0 0 7 18.5Z')],
  bridge: [R(3, 9, 18, 6, 3), C(7.5, 12, 1), C(12, 12, 1), C(16.5, 12, 1), L(7.5, 9, 7.5, 5), L(16.5, 9, 16.5, 5), L(12, 15, 12, 19)],
  container: [P('M12 2.8 20 7.2v9.6L12 21.2 4 16.8V7.2Z'), P('M4 7.2 12 11.6l8-4.4'), L(12, 11.6, 12, 21.2)],
  wireless: [P('M5 10.5a10 10 0 0 1 14 0'), P('M8 13.6a5.6 5.6 0 0 1 8 0'), C(12, 17.2, 1.4), P('M2.2 7.4a14 14 0 0 1 19.6 0')],
  loadbalancer: [C(12, 5, 2.4), C(5, 19, 2.4), C(12, 19, 2.4), C(19, 19, 2.4), P('M12 7.4v9.2M10.6 7 5.8 16.8M13.4 7l4.8 9.8')],
  vm: [R(4, 4, 16, 16, 3), R(8.5, 8.5, 7, 7, 1.5), L(9, 1.8, 9, 4), L(15, 1.8, 15, 4), L(9, 20, 9, 22.2), L(15, 20, 15, 22.2), L(1.8, 9, 4, 9), L(1.8, 15, 4, 15), L(20, 9, 22.2, 9), L(20, 15, 22.2, 15)],
  manager: [R(3, 4, 18, 13, 2), P('M7 13l3-3 2.5 2.5L17 8'), L(9, 20.5, 15, 20.5), L(12, 17, 12, 20.5)],

  // ---- interface ----
  chart: [P('M4 19.5h16'), P('M5.5 15.5l4-4.5 3.5 3 5.5-6.5'), P('M15 7.5h3.5V11')],
  disk: [R(3.5, 6, 17, 12, 2.5), L(3.5, 13, 20.5, 13), C(16.5, 15.5, .8)],
  gauge: [P('M4.5 17.5a8.5 8.5 0 1 1 15 0'), P('M12 13.5l3.5-4.5'), C(12, 14, 1.4)],
  brush: [P('M14.5 4.5l5 5-7.3 7.3-5-5Z'), P('M7.2 11.8C4.5 12.5 4.5 16 3.5 19.5c3.5-1 7-1 7.7-3.7')],
  users: [C(9, 8.5, 3.2), P('M3 19c.7-3.4 3-5.2 6-5.2s5.3 1.8 6 5.2'), P('M15.5 5.6a3 3 0 0 1 0 5.8'), P('M17.5 14.2c1.9.7 3 2.3 3.5 4.8')],
  mail: [R(3.5, 5.5, 17, 13, 2), P('M4 7l8 6 8-6')],
  history: [P('M4.5 12a7.5 7.5 0 1 0 2.2-5.3'), P('M4.5 4.5v3.2h3.2'), P('M12 8v4.3l2.8 1.7')],
  spark: [P('M12 3.5l1.8 5 5 1.8-5 1.8-1.8 5-1.8-5-5-1.8 5-1.8Z'), P('M18.5 15.5l.7 1.8 1.8.7-1.8.7-.7 1.8-.7-1.8-1.8-.7 1.8-.7Z')],
  swap: [P('M4.5 8.5h14M15 5l3.5 3.5L15 12'), P('M19.5 15.5h-14M9 12l-3.5 3.5L9 19')],
  gear: [C(12, 12, 3), P('M12 3.5v2.2M12 18.3v2.2M3.5 12h2.2M18.3 12h2.2M6 6l1.6 1.6M16.4 16.4 18 18M6 18l1.6-1.6M16.4 7.6 18 6')],
  logout: [P('M14 4.5H6.5a1 1 0 0 0-1 1v13a1 1 0 0 0 1 1H14'), P('M10.5 12h10M17 8.5l3.5 3.5-3.5 3.5')],
  upload: [P('M12 15.5V4.5M8 8.5l4-4 4 4'), P('M4.5 15v3.5a1 1 0 0 0 1 1h13a1 1 0 0 0 1-1V15')],
  download: [P('M12 4.5v11M8 11.5l4 4 4-4'), P('M4.5 15v3.5a1 1 0 0 0 1 1h13a1 1 0 0 0 1-1V15')],
  dots: [C(6, 12, 1.3), C(12, 12, 1.3), C(18, 12, 1.3)],
  list: [L(9, 7, 20, 7), L(9, 12, 20, 12), L(9, 17, 20, 17), C(5, 7, .9), C(5, 12, .9), C(5, 17, .9)],
  grid: [R(4, 4, 6.5, 6.5, 1.5), R(13.5, 4, 6.5, 6.5, 1.5), R(4, 13.5, 6.5, 6.5, 1.5), R(13.5, 13.5, 6.5, 6.5, 1.5)],
  pulse: [P('M3.5 12.5h4l2-5 4 10 2-5h5')],
  user: [C(12, 8.5, 3.6), P('M5 19.5c.9-3.6 3.6-5.6 7-5.6s6.1 2 7 5.6')],
  move: [P('M3.5 7V5.5a1 1 0 0 1 1-1h4.7l2 2.3h8.3a1 1 0 0 1 1 1V18.5a1 1 0 0 1-1 1h-15a1 1 0 0 1-1-1Z'), P('M9 13.5h6.5M13 11l2.5 2.5L13 16')],
  copy: [R(8.5, 8.5, 11, 11, 2), P('M15.5 8.5V5.5a1 1 0 0 0-1-1h-9a1 1 0 0 0-1 1v9a1 1 0 0 0 1 1h3')],
  eye: [P('M2.8 12S6 5.8 12 5.8 21.2 12 21.2 12 18 18.2 12 18.2 2.8 12 2.8 12Z'), C(12, 12, 2.8)],
  lock: [R(5, 10.5, 14, 10, 2.2), P('M8 10.5V7.8a4 4 0 0 1 8 0v2.7'), P('M12 14.5v2.2')],
  unlock: [R(5, 10.5, 14, 10, 2.2), P('M8 10.5V7.8a4 4 0 0 1 7.7-1.5'), P('M12 14.5v2.2')],
  select: [P('M4 9V5.5A1.5 1.5 0 0 1 5.5 4H9M15 4h3.5A1.5 1.5 0 0 1 20 5.5V9M20 15v3.5a1.5 1.5 0 0 1-1.5 1.5H15M9 20H5.5A1.5 1.5 0 0 1 4 18.5V15')],
  eyeOff: [P('M4 4l16 16'), P('M9.8 6.1c.7-.2 1.4-.3 2.2-.3 6 0 9.2 6.2 9.2 6.2a17 17 0 0 1-2.6 3.3M6.4 7.6A16 16 0 0 0 2.8 12S6 18.2 12 18.2c1.5 0 2.8-.4 4-1'), P('M10 10a2.8 2.8 0 0 0 4 4')],
  panelLeft: [R(3.5, 4.5, 17, 15, 2.5), L(9.5, 4.5, 9.5, 19.5), P('M5.8 8.5h1.5M5.8 11h1.5M5.8 13.5h1.5')],
  panelRight: [R(3.5, 4.5, 17, 15, 2.5), L(14.5, 4.5, 14.5, 19.5), P('M16.7 8.5h1.5M16.7 11h1.5M16.7 13.5h1.5')],
  pause: [R(6.5, 5, 3.6, 14, 1), R(13.9, 5, 3.6, 14, 1)],
  flow: [C(4.5, 12, 2), C(19.5, 12, 2), L(6.5, 12, 17.5, 12), R(9, 4.5, 6, 4.5, 1), P('M9.4 5l2.6 2 2.6-2'), R(9, 15, 6, 4.5, 1), P('M9.4 15.5l2.6 2 2.6-2')],
  play: [P('M7 4.8v14.4a.8.8 0 0 0 1.2.7l11.4-7.2a.8.8 0 0 0 0-1.4L8.2 4.1A.8.8 0 0 0 7 4.8Z')],
  stop: [R(5.5, 5.5, 13, 13, 2.5)],
  wipe: [P('M3.5 12a8.5 8.5 0 1 0 2.6-6.1'), P('M3.3 3.8v4.6h4.6')],
  connect: [C(5.5, 18.5, 2.3), C(18.5, 5.5, 2.3), P('M7.3 16.7 16.7 7.3')],
  text: [P('M5 6V4.5h14V6'), L(12, 4.5, 12, 19.5), L(9, 19.5, 15, 19.5)],
  plus: [L(12, 5, 12, 19), L(5, 12, 19, 12)],
  minus: [L(5, 12, 19, 12)],
  fit: [P('M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5')],
  tag: [P('M3.5 12.6V4.5a1 1 0 0 1 1-1h8.1l8 8a1.4 1.4 0 0 1 0 2l-7 7a1.4 1.4 0 0 1-2 0Z'), C(8.2, 8.2, 1.4)],
  refresh: [P('M20 11a8 8 0 0 0-14.3-4.6L3.8 8.5'), P('M3.6 3.8v4.7h4.7'), P('M4 13a8 8 0 0 0 14.3 4.6l1.9-2.1'), P('M20.4 20.2v-4.7h-4.7')],
  terminal: [R(2.5, 4, 19, 16, 2.5), P('M6.5 9l3 3-3 3'), L(12, 15, 17, 15)],
  sun: [C(12, 12, 4.2), P('M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4')],
  moon: [P('M20 14.6A8.2 8.2 0 0 1 9.4 4a8.4 8.4 0 1 0 10.6 10.6Z')],
  search: [C(10.8, 10.8, 6.8), L(15.8, 15.8, 20.5, 20.5)],
  trash: [P('M4 6.5h16M9.5 6.5V4.3h5v2.2M6.3 6.5l.9 13.2a1 1 0 0 0 1 .9h7.6a1 1 0 0 0 1-.9l.9-13.2')],
  edit: [P('M15.4 4.6a2 2 0 0 1 2.9 0l1.1 1.1a2 2 0 0 1 0 2.9L8.6 19.4 4 20l.6-4.6Z'), L(13.5, 6.5, 17.5, 10.5)],
  save: [P('M5 3.5h11.5L20.5 7.5V19a1.5 1.5 0 0 1-1.5 1.5H5A1.5 1.5 0 0 1 3.5 19V5A1.5 1.5 0 0 1 5 3.5Z'), P('M7.5 3.5v5h8v-5'), R(7, 13, 10, 7.5, 1)],
  capture: [C(12, 12, 8.5), C(12, 12, 4.5), C(12, 12, 1.2)],
  linkdown: [C(5.5, 18.5, 2.3), C(18.5, 5.5, 2.3), P('M7.3 16.7 10.5 13.5M13.5 10.5l3.2-3.2'), L(4, 4, 20, 20)],
  linkup: [C(5.5, 18.5, 2.3), C(18.5, 5.5, 2.3), P('M7.3 16.7 16.7 7.3')],
  chevronLeft: [P('M14.5 5.5 8 12l6.5 6.5')],
  chevronRight: [P('M9.5 5.5 16 12l-6.5 6.5')],
  close: [L(6, 6, 18, 18), L(18, 6, 6, 18)],
  layers: [P('M12 3.5 21 8l-9 4.5L3 8Z'), P('M3 12.2l9 4.5 9-4.5'), P('M3 16.2l9 4.5 9-4.5')],
  folder: [P('M3.5 7V5.5a1 1 0 0 1 1-1h4.7l2 2.3h8.3a1 1 0 0 1 1 1V18.5a1 1 0 0 1-1 1h-15a1 1 0 0 1-1-1Z')],
  classic: [R(3, 4, 18, 16, 2), L(3, 9, 21, 9), L(9, 9, 9, 20)],
  power: [P('M12 3v8'), P('M6.6 6.6a7.5 7.5 0 1 0 10.8 0')],
};

// Finer device kinds that reuse a line icon when the symbol set is off.
const ALIAS = { nac: 'firewall', ips: 'firewall', sdwan: 'router', storage: 'server' };
const partsOf = (name) => ICONS[name] || ICONS[ALIAS[name]] || ICONS.vm;

// ---- Affinity symbol set (github.com/ecceman/affinity, Unlicense) ----
// Colored square tiles for devices, a round cloud for networks. Served from
// img/affinity/<glyph>.svg. The line icons stay as the alternative style.
const ART = new Set(['router', 'switch', 'l3switch', 'sdwan', 'firewall', 'nac', 'ips', 'server', 'pc', 'manager',
  'storage', 'vm', 'loadbalancer', 'wireless', 'container', 'cloud']);
const STYLE_KEY = 'studio-icon-style';
export function iconStyle() {
  try { return localStorage.getItem(STYLE_KEY) === 'line' ? 'line' : 'symbols'; } catch { return 'symbols'; }
}
export function setIconStyle(v) { try { localStorage.setItem(STYLE_KEY, v); } catch { /* storage blocked */ } }
export function artUrl(glyph) {
  return iconStyle() === 'symbols' && ART.has(glyph) ? `img/affinity/${glyph}.svg` : null;
}
// Whole-tile symbol as an SVG <image>, or null when the line style applies.
export function artImage(glyph, x, y, size) {
  const url = artUrl(glyph);
  return url ? s('image', { class: 'node-art', href: url, x, y, width: size, height: size, preserveAspectRatio: 'xMidYMid meet' }) : null;
}

export function icon(name, { size = 16, cls = '', title } = {}) {
  const parts = partsOf(name);
  const el = s('svg', {
    class: `ico ${cls}`.trim(), width: size, height: size, viewBox: '0 0 24 24', fill: 'none',
    stroke: 'currentColor', 'stroke-width': 1.8, 'stroke-linecap': 'round', 'stroke-linejoin': 'round',
    'aria-hidden': title ? undefined : 'true', role: title ? 'img' : undefined,
  });
  if (title) el.append(s('title', {}, title));
  for (const [tag, attrs] of parts) el.append(s(tag, attrs));
  return el;
}

// Same drawing as a <g> for embedding inside the topology SVG.
export function iconGroup(name, x, y, size) {
  const parts = partsOf(name);
  const k = size / 24;
  const g = s('g', {
    class: 'node-glyph', transform: `translate(${x},${y}) scale(${k})`, fill: 'none', stroke: 'currentColor',
    'stroke-width': 1.7, 'stroke-linecap': 'round', 'stroke-linejoin': 'round',
  });
  for (const [tag, attrs] of parts) g.append(s(tag, attrs));
  return g;
}

// ---- device categories ----
export const CATEGORIES = [
  { key: 'router', label: 'Routers', icon: 'router' },
  { key: 'switch', label: 'Switches', icon: 'switch' },
  { key: 'firewall', label: 'Security', icon: 'firewall' },
  { key: 'server', label: 'Servers & hosts', icon: 'server' },
  { key: 'container', label: 'Containers', icon: 'container' },
  { key: 'other', label: 'Other', icon: 'vm' },
];

export function categorize(text) {
  return categoryOfGlyph(deviceGlyph({ template: text }));
}

// Ordered: the first matching rule wins.
const GLYPH_RULES = [
  ['container', /(docker|container|\bxrd\b)/],
  ['manager', /(\bfmc\b|management center|dnac|vmanage|sd-?wan (manager|controller|validator)|vsmart|vbond|\bapic\b|apstra|dcnm|nexus dashboard|\bcvp\b|airwave|netedit|fabric controller|junos space|\bnms\b|librenms|zabbix|splunk)/],
  ['l3switch', /(iol switch l3|sr_?linux|srlinux|l3.?switch|multilayer)/],
  ['sdwan', /(viptela|vedge|vsmart edge|velocloud|sd-?wan edge|cedge|128t|flexvnf|citrix sd-wan)/],
  ['nac', /(clearpass|\bise\b|identity services|forescout|counteract|\bnac\b|packetfence|\bacs\b)/],
  ['ips', /(ngips|sourcefire|stealthwatch|\bips\b|\bids\b|suricata|snort|security onion)/],
  ['storage', /(freenas|truenas|synology|openfiler|open-e|\bnas\b|storage|\bsan\b)/],
  ['firewall', /(vfw|ngfw|kerio|watchguard|hillstone|qax|forcepoint|trend micro|vtps|sangfor|pulse secure|forescout|counteract|sourcefire|stealthwatch|zeus|security bench|firewall|clearpass|\bise\b|forti|\bftd\b|firepower|ngips|\basa\b|asav|paloalto|palo alto|vsrx|\bsrx\b|pfsense|opnsense|checkpoint|sophos|sonicwall|barrac+uda|stormshield|untangle|cyberoam|clavister|\busg|\bips\b|\bwsa\b|\besa\b|security appliance|alienvault)/],
  ['loadbalancer', /(vlb|kemp|loadmaster|\bltm\b|riverbed|vwaas|a10|vthunder|alteon|vadx|netscaler|big-?ip|\bf5\b|load.?balanc)/],
  ['wireless', /(vac\d|vwlc|smartzone|ruckus|wifi|wlc|wireless|c9800|capwap|access point|\bvap\b|airduct)/],
  ['pc', /(macos|\bosx\b|apple|vpcs|virtual ?pc|desktop|browser|firefox|win1[01]|windows 1|workstation|\bclient\b|android)/],
  ['server', /(freebsd|freenas|synology|openfiler|open-e|seafile|proxmox|vcenter|\bnsx\b|openstack|infoblox|ipam|nagios|logzilla|collector|prime infra|uccx|ucs-pe|asterisk|voip|dns|rpki|zeek|telemetry|ostinato|traffic gen|netropy|wan emulator|multicast|netdevops|slax|vnam|scrutinizer|log|analytics|director|orchestrator|smc|server|windows|linux|ubuntu|centos|debian|kali|\bhost\b|radius|aaa|ad lab|samba|esxi|eve-ng|cucm|unity|expressway|presence|meeting|\bacs\b|context directory|amp cloud|endpoint|soft-roce)/],
  ['switch', /(voss|titanium|nx-?osv|ocnos|switch|\bl2\b|-l2-|_l2|nxos|nexus|veos|arista|cumulus|viosl2|sonic|os10|aruba.?os-?cx|exos|extremexos|\bovs|vqfx|qfx|vex|catalyst 9000|\bc9k|cat9k|cloudengine|\bce\d)/],
  ['router', /(vsr\d|isrv|vbras|juniper rr|olive|tnsr|velocloud|flexvnf|openwrt|ikuai|panabit|s-terra|citrix sd-wan|router|\biol\b|i86bi|vios|csr|catalyst 8000|cat8|c8000|edge|xrv|\bxr\b|vmx|junos|vyos|mikrotik|routeros|frr|dynamips|\bc\d{4}\b|sros|7750|nokia|huawei|netengine|\bne\d|viptela|128t|\basr\b|\bisr\b|vrouter|danos|ruijie|bgp)/],
];

// Picks the glyph for a node from its template, image and icon file name.
export function deviceGlyph(node) {
  const t = `${node.template || ''} ${node.image || ''} ${node.icon || ''}`.toLowerCase();
  // IOL images: L2 images are switches, L3 images routers
  if (/(\biol\b|i86bi)/.test(t) && !/switch l3/.test(t)) return /(l2|switch)/.test(t) ? 'switch' : 'router';
  for (const [glyph, re] of GLYPH_RULES) if (re.test(t)) return glyph;
  return 'vm';
}

export function categoryOfGlyph(glyph) {
  return { router: 'router', sdwan: 'router', switch: 'switch', l3switch: 'switch', firewall: 'firewall', nac: 'firewall', ips: 'firewall',
    server: 'server', pc: 'server', storage: 'server',
    manager: 'server', container: 'container', wireless: 'other', loadbalancer: 'other', vm: 'other' }[glyph] || 'other';
}
