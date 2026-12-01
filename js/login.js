// Sign-in page. Posts to PNET's own sign-in endpoint (v8 /api/auth; 4.x the
// store's offline login with its captcha), which sets the same session cookie
// the standard UI uses, so both interfaces share one login.
import { api } from './api.js';
import { IS4, ISEVE, PLATFORM } from './flavor.js';
import { h } from './ui.js';
import { icon } from './icons.js';

export function renderLogin(root, { next, onSignedIn }) {
  document.body.classList.add('auth');
  const alertEl = h('div', { class: 'auth-alert', role: 'alert', hidden: true });
  const user = h('input', { id: 'auth-user', name: 'username', autocomplete: 'username', required: true, autocapitalize: 'off', spellcheck: 'false' });
  const pass = h('input', { id: 'auth-pass', name: 'password', type: 'password', autocomplete: 'current-password', required: true });
  const eye = h('button', { type: 'button', class: 'icon-btn eye', title: 'Show password', 'aria-label': 'Show password',
    onclick: () => {
      const show = pass.type === 'password';
      pass.type = show ? 'text' : 'password';
      eye.replaceChildren(icon(show ? 'eyeOff' : 'eye', { size: 16 }));
      eye.title = show ? 'Hide password' : 'Show password';
      eye.setAttribute('aria-label', eye.title);
    } }, icon('eye', { size: 16 }));
  const savedPref = localStorage.getItem('studio-console-pref') || 'html5';
  const consolePref = h('select', { id: 'auth-console', name: 'console' },
    h('option', { value: 'html5', selected: savedPref === 'html5' || undefined }, 'In the browser (HTML5)'),
    h('option', { value: 'native', selected: savedPref === 'native' || undefined }, 'Native apps on this computer'));
  // 4.x asks for a captcha on every sign-in attempt.
  const capInput = h('input', { id: 'auth-captcha', name: 'captcha', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', inputmode: 'text' });
  const capImg = h('img', { class: 'captcha-img', alt: 'Captcha: type the characters shown', width: 120, height: 40 });
  const capBtn = h('button', { type: 'button', class: 'captcha-btn', title: 'New captcha', 'aria-label': 'Show a new captcha', onclick: () => loadCaptcha() }, capImg);
  const capField = IS4 ? h('label', { class: 'field', for: 'auth-captcha' }, h('span', {}, 'Captcha'),
    h('div', { class: 'captcha-row' }, capBtn, capInput), h('small', {}, 'Type the characters in the picture. Click it for a new one.')) : null;
  async function loadCaptcha() {
    if (!IS4) return;
    capInput.value = '';
    try { capImg.src = await api.captcha(); capBtn.classList.remove('err'); } catch { capImg.removeAttribute('src'); capBtn.classList.add('err'); }
  }
  loadCaptcha();
  const submit = h('button', { class: 'btn primary block', type: 'submit' }, 'Sign in');
  const versionEl = h('span', {}, '');
  api.version().then((v) => { if (v && v.version) versionEl.textContent = `${PLATFORM} ${v.version}`; });

  const form = h('form', { class: 'auth-form', novalidate: true },
    alertEl,
    h('label', { class: 'field', for: 'auth-user' }, h('span', {}, 'Username'), user),
    h('label', { class: 'field', for: 'auth-pass' }, h('span', {}, 'Password'), h('div', { class: 'pw-wrap' }, pass, eye)),
    h('label', { class: 'field', for: 'auth-console' }, h('span', {}, 'Open consoles'), consolePref,
      h('small', {}, ISEVE ? 'Studio\'s console tabs need "In the browser" on EVE-NG.' : 'Used by the standard PNET interface. Studio always opens consoles in the browser.')),
    capField,
    submit);

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    alertEl.hidden = true;
    if (!user.value.trim() || !pass.value) { showError('Enter your username and password.'); return; }
    if (IS4 && !capInput.value.trim()) { showError('Type the characters from the captcha.'); capInput.focus(); return; }
    submit.disabled = true;
    submit.textContent = 'Signing in…';
    localStorage.setItem('studio-console-pref', consolePref.value);
    try {
      await api.login(user.value.trim(), pass.value, consolePref.value === 'html5' ? 1 : 0, capInput.value.trim());
      pass.value = '';
      document.body.classList.remove('auth');
      onSignedIn(next);
    } catch (err) {
      submit.disabled = false;
      submit.textContent = 'Sign in';
      showError(err.status === 0 ? `Cannot reach the ${PLATFORM} server.` : (err.message && !/^Request failed/.test(err.message) ? err.message : 'Wrong username or password.'));
      pass.value = '';
      pass.focus();
      loadCaptcha();
    }
  });
  function showError(msg) { alertEl.textContent = msg; alertEl.hidden = false; }

  root.replaceChildren(h('div', { class: 'auth-page' },
    h('div', { class: 'auth-card' },
      h('div', { class: 'auth-brand' }, h('img', { src: 'img/logo.svg', alt: '', width: 40, height: 40 }),
        h('div', {}, h('h1', {}, `${PLATFORM} Studio`), h('p', { class: 'muted' }, `Sign in to ${location.hostname}`))),
      form,
      h('div', { class: 'auth-foot muted' }, versionEl, h('a', { href: ISEVE ? '/?classic=1' : IS4 ? '/store/public/auth/login/offline?classic=1' : '/login/?classic=1' }, 'Standard sign-in page')))));
  setTimeout(() => (user.value ? pass : user).focus(), 0);
  return { destroy() { document.body.classList.remove('auth'); } };
}
