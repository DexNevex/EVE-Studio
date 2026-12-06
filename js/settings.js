// Settings: default landing page, appearance, packet flow reset, about.
import { api, consoleMode, setConsoleMode } from './api.js';
import { termFont, setTermFont } from './consoles.js';
import { highlightOn, setHighlightOn, customRules, setCustomRules, rulesFromJson } from './highlight.js';
import { h, toast } from './ui.js';
import { setCrumbs, setTopActions, getThemeChoice, setThemeChoice } from './app.js';
import { icon, iconStyle, setIconStyle } from './icons.js';
import { CLASSIC_URL, PLATFORM, GUAC } from './flavor.js';

const COOKIE = 'studio_default';
export const STUDIO_VERSION = '2.2';

export function studioIsDefault() {
  return document.cookie.split(/;\s*/).includes(`${COOKIE}=1`);
}

function setStudioDefault(on) {
  // Read by Apache (pnet-studio.conf): "/", "/main/" and "/login/" redirect to
  // Studio while this cookie is set. Per browser, so other people's choice
  // is untouched.
  const secure = location.protocol === 'https:' ? '; Secure' : '';
  document.cookie = on
    ? `${COOKIE}=1; Path=/; Max-Age=${10 * 365 * 86400}; SameSite=Lax${secure}`
    : `${COOKIE}=; Path=/; Max-Age=0; SameSite=Lax${secure}`;
}

export async function renderSettings(root) {
  setCrumbs([{ label: 'Settings' }]);
  setTopActions([]);

  const toggle = (checked, onchange) => h('label', { class: 'switch' },
    h('input', { type: 'checkbox', role: 'switch', checked: checked || undefined, onchange: (e) => onchange(e.target.checked) }), h('span', { class: 'track' }));

  const themeSeg = () => h('div', { class: 'seg', role: 'radiogroup', 'aria-label': 'Theme' },
    ...[['system', 'System'], ['light', 'Light'], ['dark', 'Dark']].map(([v, l]) => h('button', {
      class: getThemeChoice() === v ? 'on' : '', role: 'radio', 'aria-checked': String(getThemeChoice() === v),
      onclick: (e) => { setThemeChoice(v); e.currentTarget.parentElement.replaceWith(themeSeg()); } }, l)));

  const iconSeg = () => h('div', { class: 'seg', role: 'radiogroup', 'aria-label': 'Node icons' },
    ...[['symbols', 'Symbols'], ['line', 'Line icons']].map(([v, l]) => h('button', {
      class: iconStyle() === v ? 'on' : '', role: 'radio', 'aria-checked': String(iconStyle() === v),
      onclick: (e) => { setIconStyle(v); e.currentTarget.parentElement.replaceWith(iconSeg()); } }, l)));

  // Console highlighting rules: the defaults, or an imported iTerm2 profile.
  const fileIn = h('input', { type: 'file', accept: '.json,application/json', hidden: true, onchange: async (e) => {
    const f = e.target.files[0]; e.target.value = '';
    if (!f) return;
    try {
      const rules = rulesFromJson(await f.text());
      setCustomRules(rules);
      toast(`Imported ${rules.length} highlight rule${rules.length > 1 ? 's' : ''}`, 'success');
      rulesRow.replaceWith(rulesRow = rulesControl());
    } catch (err) { toast(err.message || 'That file has no highlight rules', 'error'); }
  } });
  const rulesControl = () => {
    const c = customRules();
    return h('div', { class: 'btn-row' },
      h('span', { class: 'muted small' }, c ? `${c.length} imported rules` : 'Built-in network rules'),
      h('button', { class: 'btn ghost sm', onclick: () => fileIn.click() }, icon('download', { size: 14 }), 'Import iTerm2 profile…'),
      c ? h('button', { class: 'btn ghost sm', onclick: () => { setCustomRules(null); toast('Back to the built-in rules', 'success'); rulesRow.replaceWith(rulesRow = rulesControl()); } }, 'Reset') : null);
  };
  let rulesRow = rulesControl();
  const modeSeg = () => h('div', { class: 'seg', role: 'radiogroup', 'aria-label': 'Console type' },
    ...[['text', 'Text (highlighting)'], ['guac', 'Guacamole']].map(([v, l]) => h('button', {
      class: consoleMode() === v ? 'on' : '', role: 'radio', 'aria-checked': String(consoleMode() === v),
      onclick: (e) => { setConsoleMode(v); e.currentTarget.parentElement.replaceWith(modeSeg()); toast('Applies to consoles you open from now on', 'info'); } }, l)));
  // Console font: a preset list plus "Other" for any installed font.
  const FONTS = ['Monaco', 'Menlo', 'SF Mono', 'JetBrains Mono', 'Fira Code', 'Cascadia Mono', 'Consolas', 'Courier New'];
  const tf = termFont();
  const sample = h('div', { class: 'font-sample' }, 'Router#show ip int br  10.0.12.1  up');
  const paintSample = () => { const f = termFont(); sample.style.fontFamily = `"${f.name}", monospace`; sample.style.fontSize = f.size + 'px'; };
  const custom = h('input', { class: 'font-custom', type: 'text', placeholder: 'Font name', value: FONTS.includes(tf.name) ? '' : tf.name, hidden: FONTS.includes(tf.name) || undefined,
    onchange: (e) => { if (e.target.value.trim()) { setTermFont(e.target.value.trim()); paintSample(); } } });
  const fontSel = h('select', { 'aria-label': 'Console font', onchange: (e) => {
    const other = e.target.value === '';
    custom.hidden = !other;
    if (other) custom.focus(); else { setTermFont(e.target.value); paintSample(); }
  } }, ...FONTS.map((f) => h('option', { value: f, selected: f === tf.name || undefined }, f)),
  h('option', { value: '', selected: !FONTS.includes(tf.name) || undefined }, 'Other…'));
  const sizeIn = h('input', { type: 'number', min: 9, max: 28, value: tf.size, 'aria-label': 'Font size', class: 'font-size',
    onchange: (e) => { setTermFont(undefined, Number(e.target.value) || 14); paintSample(); } });
  paintSample();
  const modeRow = h('div', { hidden: true });
  if (GUAC) {
    api.bridgeAvailable().then((up) => {
      modeRow.replaceWith(up
        ? row('Console type', 'Text consoles are drawn by Studio and can be highlighted. Guacamole is the platform\'s own console. VNC and RDP nodes always use Guacamole.', modeSeg())
        : row('Console type', 'Text consoles need Studio\'s console bridge on this server (re-run install.sh). Until then consoles open in Guacamole, which can\'t be highlighted.', h('span', { class: 'pill' }, 'Guacamole')));
    });
  }

  const versionEl = h('dd', {}, '…');
  api.version().then((v) => { versionEl.textContent = (v && v.version) || 'unknown'; });

  const row = (title, desc, control) => h('div', { class: 'set-row' },
    h('div', { class: 'set-text' }, h('h3', {}, title), h('p', { class: 'muted' }, desc)), control);

  root.append(h('div', { class: 'labs-page settings-page' },
    h('header', { class: 'page-card page-head' }, h('div', { class: 'page-title' }, h('h1', {}, 'Settings'))),
    h('section', { class: 'page-card set-card' },
      h('h2', {}, icon('layers', { size: 16 }), 'Start page'),
      row(`Open ${PLATFORM} Studio by default`,
        `Going to this server's address or signing in opens Studio instead of the standard ${PLATFORM} interface. Applies to this browser only. The Classic UI button still opens the standard interface.`,
        toggle(studioIsDefault(), (on) => { setStudioDefault(on); toast(on ? 'Studio is now your start page in this browser' : `The standard ${PLATFORM} interface is your start page again`, 'success'); }))),
    h('section', { class: 'page-card set-card' },
      h('h2', {}, icon('sun', { size: 16 }), 'Appearance'),
      row('Theme', 'System follows your Mac\'s light or dark setting.', themeSeg()),
      row('Node icons', 'Symbols are colored network-diagram tiles (Affinity set, public domain). Line icons are Studio\'s own outline style.', iconSeg())),
    h('section', { class: 'page-card set-card' },
      h('h2', {}, icon('terminal', { size: 16 }), 'Consoles'),
      row('Font', 'Used by text consoles. Pick the one your terminal uses (iTerm2: Settings > Profiles > Text). The font has to be installed on this computer.',
        h('div', { class: 'font-pick' }, h('div', { class: 'font-row' }, fontSel, custom, sizeIn, h('span', { class: 'muted small' }, 'px')), sample)),
      row('Highlight output', 'Colors IP and MAC addresses, interfaces, up/down states, syslog severities, errors and prompts, like iTerm2 highlight triggers.',
        toggle(highlightOn(), (on) => { setHighlightOn(on); toast(on ? 'Highlighting on' : 'Highlighting off', 'success'); })),
      row('Highlight rules', 'Import the "Highlight Text" triggers from an iTerm2 profile (Settings > Profiles > Other Actions > Save Profile as JSON).', h('div', {}, rulesRow, fileIn)),
      modeRow),
    api.linkwatchAvailable && h('section', { class: 'page-card set-card' },
      h('h2', {}, icon('flow', { size: 16 }), 'Packet flow'),
      row('Reset packet flow', 'Restores the default protocols (ICMP, ARP, STP, CDP, OSPF, Other), animation speed and window position.',
        h('button', { class: 'btn ghost', onclick: () => {
          for (const k of ['studio-flow-protocols', 'studio-flow-hidden', 'studio-flow-speed', 'studio-flow-pos']) localStorage.removeItem(k);
          toast('Packet flow settings reset', 'success');
        } }, icon('refresh', { size: 14 }), 'Reset'))) || null,
    h('section', { class: 'page-card set-card' },
      h('h2', {}, icon('gauge', { size: 16 }), 'About'),
      h('dl', { class: 'detail-meta about' },
        h('dt', {}, `${PLATFORM} Studio`), h('dd', {}, STUDIO_VERSION),
        h('dt', {}, PLATFORM), versionEl,
        h('dt', {}, 'Server'), h('dd', {}, location.host),
        h('dt', {}, 'Standard interface'), h('dd', {}, h('a', { href: CLASSIC_URL }, `Open the classic ${PLATFORM} UI`))))));
  return { destroy() {} };
}
