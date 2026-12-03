import { api, button, e, page, readForm } from './ui.mjs';
import { about, community, content, dashboard, feedback, forgotPassword, home, login, profileView, registration } from './views.mjs';
import { administration } from './admin.mjs';

const main = document.querySelector('main');
const menu = document.querySelector('#menu');
const nav = document.querySelector('#navigation');
const account = document.querySelector('#account');
const toast = document.querySelector('#toast');
const themeToggle = document.querySelector('#theme-toggle');
let theme = localStorage.getItem('eco-theme');
if (theme !== 'light' && theme !== 'dark') theme = matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
let session;
let draft = {};
let step = 0;
let generation = 0;
let toastTimer;
let notice = new URL(location.href).searchParams.get('notice') || '';
if (notice) history.replaceState(null, '', location.pathname + location.hash);

function applyTheme() {
  document.documentElement.dataset.theme = theme;
  const next = theme === 'dark' ? 'light' : 'dark';
  themeToggle.setAttribute('aria-label', 'Switch to ' + next + ' theme');
  themeToggle.setAttribute('title', 'Switch to ' + next + ' theme');
  themeToggle.setAttribute('aria-pressed', String(theme === 'light'));
  themeToggle.querySelector('span').textContent = theme === 'dark' ? '☼' : '☾';
  document.querySelector('meta[name="theme-color"]').content = theme === 'dark' ? '#091812' : '#eff5ef';
}
applyTheme();
themeToggle.addEventListener('click', () => {
  theme = theme === 'dark' ? 'light' : 'dark';
  localStorage.setItem('eco-theme', theme);
  applyTheme();
});

function applyHeader(route) {
  const links = [['home','Home'],['about','About'],['missions','Missions'],['events','Upcoming events'],['community','Community'],['feedback','Feedback']];
  if (session.user?.permissions.length) links.push(['admin','Administration']);
  nav.innerHTML = links.map(([path,label]) => `<a href="#${path}"${path === route ? ' aria-current="page"' : ''}>${e(label)}</a>`).join('');
  account.href = session.user ? '#dashboard' : '#login';
  account.textContent = session.user ? 'Dashboard' : 'Join the club';
  if (session.brand.logo) {
    for (const mark of document.querySelectorAll('.brand-mark')) {
      if (!mark.querySelector('img')) mark.innerHTML = '<img src="/club-logo" alt="" width="39" height="39">';
    }
  }
}

function membershipFields() {
  const form = main.querySelector('form[data-profile-step]');
  if (!form?.elements.membership) return;
  const university = form.querySelector('[data-university]');
  const student = form.querySelector('[data-student]');
  const isUniversity = form.elements.membership.value === 'University';
  const isStudent = isUniversity && form.elements.position.value === 'Student';
  university.hidden = !isUniversity;
  student.hidden = !isStudent;
  for (const key of ['position','faculty']) form.elements[key].disabled = !isUniversity;
  for (const key of ['year','group_name']) form.elements[key].disabled = !isStudent;
}

function announce(message) {
  clearTimeout(toastTimer);
  toast.textContent = message;
  toast.hidden = false;
  toastTimer = setTimeout(() => { toast.hidden = true; }, 4000);
}

async function render({ focus = false, refresh = false } = {}) {
  const current = ++generation;
  if (focus) main.innerHTML = '<div class="loading" role="status">Loading…</div>';
  const hash = location.hash.slice(1) || 'home';
  const separator = hash.indexOf('?');
  const parts = (separator < 0 ? hash : hash.slice(0,separator)).split('/');
  const params = new URLSearchParams(separator < 0 ? '' : hash.slice(separator + 1));
  const route = parts[0];
  try {
    if (!session || refresh) session = await api('session');
    applyHeader(route);
    let html;
    if (route === 'home') html = await home(session);
    else if (route === 'about') html = about(session);
    else if (route === 'login') { html = login(session,notice); notice = ''; }
    else if (route === 'register') { html = registration(session,notice); notice = ''; }
    else if (route === 'forgot-password') { html = forgotPassword(session,notice); notice = ''; }
    else if (route === 'missions' || route === 'events') html = await content(session,route,parts,params);
    else if (route === 'community') html = await community(session,params);
    else if (route === 'feedback') html = await feedback(session,parts[1]);
    else if (route === 'dashboard') html = await dashboard(session);
    else if (route === 'profile') html = await profileView(session,step,draft);
    else if (route === 'admin') html = await administration(session,parts,params);
    else html = page('Page not found', null, button('Back to home','#home',true), { reading:true });
    if (current !== generation) return;
    main.innerHTML = html;
    membershipFields();
  } catch (error) {
    if (current !== generation) return;
    main.innerHTML = page('This page could not load', error.message, '<div class="buttons">' +
      '<button type="button" class="button button-primary" data-retry>Retry</button>' + button('Back to home','#home') + '</div>', { reading:true });
  }
  if (focus) {
    main.focus({ preventScroll: true });
    window.scrollTo(0,0);
  }
}

function closeMenu() {
  nav.dataset.open = 'false';
  menu.setAttribute('aria-expanded','false');
  menu.setAttribute('aria-label','Open navigation');
}

menu.addEventListener('click', () => {
  if (nav.dataset.open === 'true') { closeMenu(); return; }
  nav.dataset.open = 'true';
  menu.setAttribute('aria-expanded','true');
  menu.setAttribute('aria-label','Close navigation');
});

addEventListener('keydown', event => { if (event.key === 'Escape' && nav.dataset.open === 'true') { closeMenu(); menu.focus(); } });
addEventListener('hashchange', () => {
  if (location.hash === '#main') { main.focus(); return; }
  closeMenu();
  render({ focus:true });
});

main.addEventListener('change', event => {
  if (event.target.closest('[data-profile-step]')) membershipFields();
});
main.addEventListener('click', event => {
  if (event.target.closest('[data-retry]')) render({ focus:true,refresh:true });
  if (event.target.closest('[data-step-back]')) {
    const form = event.target.closest('form');
    Object.assign(draft,readForm(form));
    step = Number(form.dataset.profileStep) - 1;
    render();
  }
});

main.addEventListener('submit', async event => {
  const form = event.target;
  if (!form.matches('[data-api],[data-search],[data-profile-step]')) return;
  event.preventDefault();
  const values = readForm(form);
  if (form.dataset.search) {
    const query = new URLSearchParams(Object.entries(values).filter(([,value]) => value));
    const hash = '#' + form.dataset.search + (query.size ? '?' + query : '');
    if (location.hash === hash) await render(); else location.hash = hash;
    return;
  }
  const formStep = 'profileStep' in form.dataset ? Number(form.dataset.profileStep) : null;
  const errorBox = form.querySelector('[data-form-error]');
  const submit = form.querySelector('button[type=submit]');
  if (submit.disabled) return;
  submit.disabled = true;
  errorBox.textContent = '';
  try {
    if (formStep !== null) {
      Object.assign(draft,values);
      if (formStep === 2 || formStep === 3) {
        if (formStep === 2) {
          if (!/^\+[1-9]\d{6,14}$/.test(values.phone.replace(/[\s().-]/g,''))) throw new Error('Enter an international phone number beginning with + and a country code.');
          if (!/^@?[A-Za-z0-9_]{5,32}$/.test(values.telegram_username.trim())) throw new Error('Enter a valid Telegram username.');
        }
        step = formStep + 1;
        if (!location.hash.startsWith('#profile')) location.hash = '#profile'; else await render();
      } else {
        await api('profile','PATCH',draft);
        draft = {};
        step = 0;
        session = await api('session');
        announce(formStep === 0 ? 'Profile saved.' : 'Registration submitted.');
        if (formStep === 4) location.hash = '#dashboard'; else await render();
      }
      return;
    }
    const path = form.dataset.api;
    const method = form.dataset.method;
    if (path === 'auth/register') {
      if (values.password !== values.confirm_password) throw new Error('The passwords do not match.');
      delete values.confirm_password;
    }
    if (typeof values.published === 'string') values.published = values.published === '1';
    if (path === 'admin/roles' || path.startsWith('admin/roles/')) values.permissions ||= [];
    if (values.action === 'roles') values.roles ||= [];
    await api(path,method,values);
    if (path === 'logout') { session = await api('session'); draft = {}; step = 0; }
    if (path === 'auth/login' || path === 'auth/register') {
      session = await api('session');
      announce(path === 'auth/register' ? 'Account created.' : 'Signed in.');
      location.hash = session.user?.registered ? '#dashboard' : '#profile';
      return;
    }
    if (path === 'auth/reset/request') {
      announce('If an account exists, a reset code was sent. Check your inbox and spam folder.');
      return;
    }
    if (path === 'auth/reset/confirm') {
      session = await api('session');
      announce('Password changed. Sign in with your new password.');
      location.hash = '#login';
      return;
    }
    announce(path === 'logout' ? 'Signed out.' : 'Changes saved.');
    if (form.dataset.after && location.hash !== form.dataset.after) location.hash = form.dataset.after;
    else await render();
  } catch (error) {
    errorBox.textContent = error.message;
  } finally {
    submit.disabled = false;
  }
});

const spotlight = document.getElementById('spotlight');
const motion = matchMedia('(hover:hover) and (pointer:fine) and (prefers-reduced-motion:no-preference)');
let target = [0,0];
let current = [0,0];
let frame = 0;
function light() {
  current = current.map((value,index) => value + (target[index] - value) * .19);
  spotlight.style.setProperty('--x',current[0] + 'px');
  spotlight.style.setProperty('--y',current[1] + 'px');
  frame = Math.hypot(target[0]-current[0],target[1]-current[1]) > .4 ? requestAnimationFrame(light) : 0;
}
addEventListener('pointermove', event => {
  if (!motion.matches || event.pointerType !== 'mouse') return;
  target = [event.clientX,event.clientY];
  if (!document.body.classList.contains('spotlighting')) current = target.slice();
  document.body.classList.add('spotlighting');
  if (!frame) frame = requestAnimationFrame(light);
});
const hideSpotlight = () => document.body.classList.remove('spotlighting');
document.documentElement.addEventListener('pointerleave',hideSpotlight);
motion.addEventListener('change',hideSpotlight);
render();
