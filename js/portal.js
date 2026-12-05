// Customer portal: customers sign in with their cellphone number to book a visit, follow it,
// see their bills, tell the technician they paid, and message them. It talks only to the
// r=portal.* API, which never returns another customer's records.
import {
  html, raw, icon, setHTML, fmtDate, fmtTime, fmtDuration, money, relDay, relWord, todayISO, addDays, addMonths,
  daysBetween, telHref, smsHref, toMin, setCurrency, plural, isIdle, onWake,
} from './util.js';
import { openModal, toast, toastError, confirmDialog, showError, clearErrors, busy, formValues, closeAllLayers } from './ui.js';
import { CATS, EQUIP_TYPES, PAY_METHODS, statusBadge, pill } from './model.js';

const root = document.getElementById('root');
let csrf = '';
let status = null; // public info: is the portal open, business details
let D = null; // everything the signed-in customer may see
let lastSig = '';
let afterSignIn = '';
let lastSync = 0;
const drafts = { message: '' };

// ---------------------------------------------------------------------------
// Talking to the server
// ---------------------------------------------------------------------------

class PortalError extends Error {
  constructor(message, status, body) {
    super(message);
    this.status = status;
    this.body = body || {};
  }
}

async function call(op, { method = 'GET', body, query = {}, retried = false } = {}) {
  const qs = new URLSearchParams({ r: `portal.${op}`, ...query });
  let res;
  try {
    res = await fetch(`api/index.php?${qs}`, {
      method,
      headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf },
      body: body === undefined ? undefined : JSON.stringify(body),
      credentials: 'same-origin',
    });
  } catch {
    throw new PortalError('No connection. Check your internet and try again.', 0);
  }
  let json = null;
  try {
    json = await res.json();
  } catch {
    json = null;
  }
  // Not JSON: a server error page, or a security check from the host that only a page reload passes.
  if (!json) throw new PortalError('Something went wrong on our side. Please reload the page and try again.', res.status);
  if (json.csrf) csrf = json.csrf;
  // The page sat open long enough for the security token to change: get a fresh one and retry once.
  if (json.stale && !retried) {
    await loadStatus();
    return call(op, { method, body, query, retried: true });
  }
  if (!res.ok || json.ok === false) {
    const err = new PortalError(json.error || 'That didn\'t work. Please try again.', res.status, json);
    if (res.status === 401 && D && op !== 'login' && op !== 'password') {
      D = null;
      closeAllLayers();
      toast('Please sign in again.', { type: 'info' });
      go('#/signin');
    }
    throw err;
  }
  if (json.data) setData(json.data);
  return json;
}

async function loadStatus() {
  const res = await fetch('api/index.php?r=portal.status', { credentials: 'same-origin' });
  status = await res.json();
  csrf = status.csrf || csrf;
  return status;
}

function setData(d) {
  const sig = JSON.stringify({ ...d, now: '', today: '' });
  const changed = sig !== lastSig;
  lastSig = sig;
  D = d;
  lastSync = Date.now();
  setCurrency(d.settings?.currency);
  if (changed) render({ keepScroll: true });
}

const S = () => D?.settings || status?.settings || {};
const biz = () => S().business_name || 'Your technician';

// ---------------------------------------------------------------------------
// Helpers for this customer's records
// ---------------------------------------------------------------------------

const firstName = () => (D?.customer?.name || '').trim().split(/\s+/)[0] || 'there';
const OPEN = ['Pending', 'Confirmed', 'On the Way', 'In Progress', 'Rescheduled'];
const startOf = (a) => new Date(`${a.appt_date}T${a.start_time}`);
const apptKey = (a) => `${a.appt_date} ${a.start_time}`;

function upcoming() {
  const t = todayISO();
  return D.appointments.filter((a) => OPEN.includes(a.status) && (a.appt_date >= t || a.status === 'In Progress' || a.status === 'On the Way'))
    .sort((x, y) => apptKey(x).localeCompare(apptKey(y)));
}
function past() {
  const up = new Set(upcoming().map((a) => a.id));
  return D.appointments.filter((a) => !up.has(a.id)).sort((x, y) => apptKey(y).localeCompare(apptKey(x)));
}
const waitingRequests = () => D.requests.filter((r) => r.status === 'Pending');

/** Can the customer still cancel or move this visit online? */
function canChange(a) {
  if (!['Pending', 'Confirmed', 'Rescheduled'].includes(a.status)) return false;
  return startOf(a) - Date.now() >= (S().cancel_hours || 0) * 3600e3;
}

function equipName(e) {
  if (!e) return '';
  const name = [e.brand, e.model].filter(Boolean).join(' ');
  return `${name || EQUIP_TYPES[e.type]?.label || 'Unit'}${e.location ? ` (${e.location})` : ''}`;
}
const equip = (id) => D.equipment.find((e) => e.id === id);

function maintenanceDue(e) {
  if (!e.maintenance_months) return null;
  const from = e.last_service_date || e.install_date;
  if (!from) return null;
  const due = addMonths(from, Number(e.maintenance_months));
  return { due, days: daysBetween(todayISO(), due) };
}

function billState(i) {
  if (i.balance <= 0.004) return { label: 'Paid', tone: 'good' };
  if (i.due_date && i.due_date < todayISO()) return { label: 'Overdue', tone: 'bad' };
  if (i.paid > 0.004) return { label: 'Partly paid', tone: 'warn' };
  return { label: 'Unpaid', tone: 'neutral' };
}

const unreadFromBusiness = () => (D ? D.messages.filter((m) => m.sender === 'owner' && !m.client_read_at).length : 0);

function whenLong(a) {
  const rel = relWord(a.appt_date);
  return `${rel ? `${rel}, ` : ''}${fmtDate(a.appt_date, 'full')} at ${fmtTime(a.start_time)}`;
}

function stamp(ts) {
  const s = String(ts);
  const d = s.slice(0, 10);
  const t = fmtTime(s.slice(11, 16));
  return d === todayISO() ? t : `${relDay(d)}, ${t}`;
}

function greeting() {
  const h = new Date().getHours();
  return h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
}

function contactButtons({ compact = false } = {}) {
  const ph = S().business_phone;
  return html`<div class="btn-row">
    ${ph ? html`<a class="btn ${compact ? 'btn-sm' : ''}" href="${telHref(ph)}">${icon('phone')}Call</a><a class="btn ${compact ? 'btn-sm' : ''}" href="${smsHref(ph)}">${icon('message')}Text</a>` : ''}
    <a class="btn ${compact ? 'btn-sm' : ''} btn-ghost" href="#/messages">${icon('send')}Message us here</a>
  </div>`;
}

// ---------------------------------------------------------------------------
// Routing
// ---------------------------------------------------------------------------

const TABS = [
  ['home', 'Home', 'home'],
  ['book', 'Book', 'plus'],
  ['bookings', 'Bookings', 'calendar'],
  ['bills', 'Bills', 'file'],
  ['messages', 'Messages', 'message'],
];
const TITLES = { home: 'Home', book: 'Book a service', bookings: 'Your bookings', bills: 'Your bills', messages: 'Messages', account: 'Your account', signin: 'Sign in', signup: 'Create your account' };
const PAGES = {};

const currentRoute = () => location.hash.replace(/^#\/?/, '').split(/[/?]/)[0];

function go(hash) {
  if (location.hash === hash) render({ focus: true });
  else location.hash = hash;
}

window.addEventListener('hashchange', () => {
  closeAllLayers();
  render({ focus: true });
});

function render({ focus = false, keepScroll = false } = {}) {
  if (!status) return;
  document.body.classList.remove('is-chat');
  if (status.unavailable) return renderClosed('down');
  if (!status.installed) return renderClosed('notready');
  if (!status.enabled) return renderClosed('off');
  let r = currentRoute();
  if (!D) {
    if (!['signin', 'signup'].includes(r)) {
      if (PAGES[r]) afterSignIn = `#/${r}`;
      r = 'signin';
      history.replaceState(null, '', '#/signin');
    }
    document.title = `${TITLES[r]} · ${biz()}`;
    renderAuth(r);
    return;
  }
  if (!PAGES[r]) {
    r = 'home';
    history.replaceState(null, '', '#/home');
  }
  if (r !== 'book' && wiz?.done) wiz = null;
  renderShell();
  const main = root.querySelector('#main');
  const y = window.scrollY;
  root.querySelectorAll('[data-tab]').forEach((a) => {
    const on = a.dataset.tab === r;
    a.classList.toggle('is-active', on);
    if (on) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  });
  const badge = root.querySelector('[data-unread]');
  const n = unreadFromBusiness();
  badge.hidden = !n;
  badge.textContent = String(n);
  root.querySelector('[data-tab="messages"]').setAttribute('aria-label', n ? `Messages, ${n} new` : 'Messages');
  document.title = `${TITLES[r]} · ${biz()}`;
  main.dataset.route = r;
  try {
    PAGES[r](main);
  } catch (err) {
    console.error(err);
    setHTML(main, html`<div class="p-page"><div class="p-card p-center"><h1>This page couldn't load</h1><p>${err.message}</p><a class="btn" href="#/home">Go home</a></div></div>`);
  }
  if (keepScroll) window.scrollTo(0, y);
  else window.scrollTo(0, 0);
  if (focus) (main.querySelector('h1') || main).focus({ preventScroll: true });
}

function renderShell() {
  if (root.querySelector('.p-app')) {
    root.querySelector('[data-initial]').textContent = (D.customer.name || '?').trim().charAt(0).toUpperCase();
    return;
  }
  setHTML(root, html`<div class="p-app">
    <a class="skip" href="#main">Skip to content</a>
    <header class="p-top">
      <div class="p-top-in">
        <a class="p-brand" href="#/home"><span class="p-logo">${icon('logo')}</span><span class="p-brand-text"><b>${biz()}</b><small>Customer portal</small></span></a>
        <nav class="p-tabs" aria-label="Portal">
          ${TABS.map(([k, label, ic]) => html`<a class="p-tab" href="#/${k}" data-tab="${k}">${icon(ic)}<span>${label}</span>${k === 'messages' ? html`<b class="p-dot" data-unread hidden></b>` : ''}</a>`)}
        </nav>
        <a class="p-me" href="#/account" data-tab="account" aria-label="Your account"><span data-initial>${(D.customer.name || '?').trim().charAt(0).toUpperCase()}</span></a>
      </div>
    </header>
    <main id="main" class="p-main" tabindex="-1"></main>
  </div>`);
}

function renderClosed(kind) {
  const s = S();
  const title = kind === 'off' ? 'Online booking is closed for now' : kind === 'down' ? 'We can\'t load this right now' : 'Not open yet';
  const body = kind === 'off'
    ? 'Please call or text us to book a visit or ask about your service.'
    : kind === 'down' ? 'Please try again in a few minutes. You can still call or text us.' : 'This booking page isn\'t set up yet. Please check back soon.';
  document.title = biz();
  setHTML(root, html`<div class="p-auth"><div class="p-auth-card p-center">
    <span class="p-auth-logo">${icon('logo')}</span>
    <h1>${title}</h1>
    <p>${body}</p>
    ${s.business_phone ? html`<div class="btn-row p-center-row"><a class="btn btn-primary" href="${telHref(s.business_phone)}">${icon('phone')}Call ${s.business_phone}</a><a class="btn" href="${smsHref(s.business_phone)}">${icon('message')}Text</a></div>` : ''}
    ${kind === 'down' ? html`<button type="button" class="btn btn-ghost" data-retry>Try again</button>` : ''}
  </div></div>`);
  root.querySelector('[data-retry]')?.addEventListener('click', start);
}

// ---------------------------------------------------------------------------
// Sign in and sign up
// ---------------------------------------------------------------------------

function pwField(name, label, autocomplete) {
  return html`<label class="field"><span class="field-label">${label}</span>
    <span class="p-pw"><input name="${name}" type="password" autocomplete="${autocomplete}" required minlength="${autocomplete === 'new-password' ? 8 : 1}"><button type="button" class="p-pw-toggle" data-pw aria-label="Show password" aria-pressed="false">Show</button></span>
    ${autocomplete === 'new-password' ? html`<span class="field-hint">At least 8 characters.</span>` : ''}</label>`;
}

function wirePwToggles(el) {
  el.addEventListener('click', (e) => {
    const b = e.target.closest('[data-pw]');
    if (!b) return;
    const inp = b.previousElementSibling;
    const show = inp.type === 'password';
    inp.type = show ? 'text' : 'password';
    b.textContent = show ? 'Hide' : 'Show';
    b.setAttribute('aria-pressed', String(show));
    b.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
  });
}

function renderAuth(r) {
  const s = S();
  const signup = r === 'signup';
  setHTML(root, html`<div class="p-auth">
    <div class="p-auth-side">
      <div class="p-auth-brand"><span class="p-auth-logo">${icon('logo')}</span><b>${biz()}</b></div>
      <p class="p-auth-pitch">Book aircon, refrigerator and water pump service, follow your technician's visit, and see your bills, all from your phone.</p>
      <ul class="p-perks">
        <li>${icon('calendar')}Pick a free time that suits you</li>
        <li>${icon('truck')}See when we're confirmed and on the way</li>
        <li>${icon('paid')}Check bills and tell us when you've paid</li>
      </ul>
    </div>
    <main class="p-auth-main">
      <form class="p-auth-card" novalidate data-auth>
        <h1 tabindex="-1">${signup ? 'Create your account' : 'Sign in'}</h1>
        <p class="muted">${signup ? 'It takes a minute. You sign in with your cellphone number.' : `Welcome back to ${biz()}.`}</p>
        <div class="form-error" role="alert" hidden></div>
        ${signup ? html`
          <label class="field"><span class="field-label">Full name</span><input name="name" autocomplete="name" required></label>
          <label class="field"><span class="field-label">Cellphone number</span><input name="phone" type="tel" inputmode="tel" autocomplete="tel" placeholder="0917 123 4567" required></label>
          ${pwField('password', 'Create a password', 'new-password')}
          <label class="field"><span class="field-label">Home address</span><input name="address" autocomplete="street-address" placeholder="House no., street, barangay, city" required></label>
          <label class="field"><span class="field-label">Landmark <small class="muted">(optional)</small></span><input name="landmark" placeholder="Near the chapel, blue gate"><span class="field-hint">Helps your technician find your house.</span></label>
          <label class="field"><span class="field-label">Email <small class="muted">(optional)</small></span><input name="email" type="email" autocomplete="email"></label>
          <label class="field p-code-field"><span class="field-label">Portal code <small class="muted">(optional)</small></span><input name="code" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="e.g. K7M2PQ9X"><span class="field-hint">Been served by us before? Ask ${biz()} for your code so your past visits and bills show up.</span></label>
          <button type="submit" class="btn btn-primary btn-block">Create account</button>
          <p class="p-auth-alt">Already have an account? <a class="link" href="#/signin">Sign in</a></p>`
        : html`
          <label class="field"><span class="field-label">Cellphone number</span><input name="phone" type="tel" inputmode="tel" autocomplete="tel" placeholder="0917 123 4567" required autofocus></label>
          ${pwField('password', 'Password', 'current-password')}
          <button type="submit" class="btn btn-primary btn-block">Sign in</button>
          <p class="p-auth-alt">New here? <a class="link" href="#/signup">Create an account</a></p>
          <p class="p-auth-help">Forgot your password? ${s.business_phone ? html`<a class="link" href="${smsHref(s.business_phone)}">Text ${biz()}</a>` : `Contact ${biz()}`} and they'll give you a temporary one.</p>`}
      </form>
    </main>
  </div>`);
  const form = root.querySelector('[data-auth]');
  wirePwToggles(form);
  if (signup) form.elements.name.focus();
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    busy(form.querySelector('[type="submit"]'), async () => {
      clearErrors(form);
      const v = formValues(form);
      const need = signup ? ['name', 'phone', 'password', 'address'] : ['phone', 'password'];
      const missing = need.find((k) => !String(v[k] || '').trim());
      if (missing) {
        showError(form, { message: 'Please fill this in.', body: { field: missing } });
        return;
      }
      try {
        lastSig = '';
        await call(signup ? 'signup' : 'login', { method: 'POST', body: v });
        const dest = afterSignIn || '#/home';
        afterSignIn = '';
        startPolling();
        go(dest);
        if (signup) toast(`Welcome, ${firstName()}! Your account is ready.`);
      } catch (err) {
        showError(form, err);
      }
    });
  });
}

// ---------------------------------------------------------------------------
// Pieces shared by several pages
// ---------------------------------------------------------------------------

const FLOW = [
  { s: 'Pending', label: 'Booked', icon: 'clock' },
  { s: 'Confirmed', label: 'Confirmed', icon: 'check' },
  { s: 'On the Way', label: 'On the way', icon: 'truck' },
  { s: 'In Progress', label: 'Working', icon: 'progress' },
  { s: 'Completed', label: 'Done', icon: 'done' },
];

function tracker(a) {
  const idx = a.status === 'Rescheduled' ? 0 : FLOW.findIndex((f) => f.s === a.status);
  return html`<ol class="flow p-flow" aria-label="Progress of this visit">
    ${FLOW.map((f, i) => html`<li class="flow-step ${i < idx ? 'is-done' : ''} ${i === idx ? 'is-current' : ''}" ${i === idx ? raw('aria-current="step"') : ''}>
      <span class="flow-btn"><span class="flow-dot">${icon(i < idx ? 'check' : f.icon)}</span><span class="flow-label">${f.label}</span></span>
    </li>`)}
  </ol>`;
}

function statusLine(a) {
  switch (a.status) {
    case 'Pending': return a.source === 'portal' ? `Got it! ${biz()} will confirm your booking soon.` : `${biz()} will confirm this visit soon.`;
    case 'Confirmed': return 'Confirmed. See you then!';
    case 'On the Way': return 'Your technician is on the way.';
    case 'In Progress': return 'Your technician is working on it now.';
    case 'Rescheduled': return `New time set. ${biz()} will confirm it with you.`;
    case 'Completed': return 'Done. Thank you!';
    case 'Cancelled': return 'This visit was cancelled.';
    default: return '';
  }
}

function visitCard(a, { hero = false } = {}) {
  const unit = a.equipment_id ? equipName(equip(a.equipment_id)) : a.brand_model;
  const change = canChange(a);
  const live = OPEN.includes(a.status);
  return html`<article class="p-card p-visit ${hero ? 'is-hero' : ''}" data-cat="${a.category || 'other'}">
    <div class="p-visit-head">
      <span class="p-cat" data-cat="${a.category || 'other'}">${icon(CATS[a.category]?.icon || 'wrench')}</span>
      <div class="p-visit-title"><h2>${a.service_name}</h2><p>${a.code}${unit ? ` · ${unit}` : ''}</p></div>
      ${statusBadge(a.status)}
    </div>
    <p class="p-when">${icon('calendar')}<span><b>${whenLong(a)}</b><small>About ${fmtDuration(a.duration_mins)}</small></span></p>
    <p class="p-where">${icon('pin')}<span>${a.address}${a.landmark ? html`<small>${a.landmark}</small>` : ''}</span></p>
    ${live ? tracker(a) : ''}
    <p class="p-status-line">${statusLine(a)}</p>
    ${live ? html`<div class="btn-row p-visit-acts">
      ${change ? html`<button type="button" class="btn btn-sm" data-move="${a.id}">${icon('repeat')}Change time</button>
        <button type="button" class="btn btn-sm btn-ghost btn-danger-text" data-cancel="${a.id}">${icon('cancel')}Cancel</button>` : ''}
      <button type="button" class="btn btn-sm btn-ghost" data-about="${a.id}">${icon('message')}Message us</button>
    </div>
    ${!change && ['Pending', 'Confirmed', 'Rescheduled'].includes(a.status) ? html`<p class="p-fine">It's less than ${plural(S().cancel_hours, 'hour')} before your visit, so please call or text to change it.</p>` : ''}` : ''}
  </article>`;
}

function requestCard(r) {
  const pref = r.preferred_date ? `${fmtDate(r.preferred_date, 'full')}${r.preferred_window && r.preferred_window !== 'Any time' ? `, ${r.preferred_window.toLowerCase()}` : ''}` : 'Any day';
  return html`<article class="p-card p-request">
    <div class="p-visit-head">
      <span class="p-cat" data-cat="${r.category || 'other'}">${icon(CATS[r.category]?.icon || 'wrench')}</span>
      <div class="p-visit-title"><h2>${r.service_name}</h2><p>${r.code} · Sent ${fmtDate(r.requested_at, 'short')}</p></div>
      ${pill('Waiting for a time', 'warn')}
    </div>
    <p class="p-when">${icon('clock')}<span><b>You'd like: ${pref}</b><small>${biz()} will pick a time and it will show up here.</small></span></p>
    <div class="btn-row"><button type="button" class="btn btn-sm btn-ghost btn-danger-text" data-cancel-req="${r.id}">${icon('cancel')}Cancel request</button></div>
  </article>`;
}

/** Shared click handling for booking cards on any page. */
async function onVisitAction(e) {
  const b = e.target.closest('button');
  if (!b) return false;
  if (b.dataset.move) {
    openReschedule(D.appointments.find((a) => a.id === Number(b.dataset.move)));
    return true;
  }
  if (b.dataset.cancel) {
    const a = D.appointments.find((x) => x.id === Number(b.dataset.cancel));
    if (!a) return true;
    const ok = await confirmDialog({ title: 'Cancel this visit?', message: `${a.service_name} on ${whenLong(a)}. ${biz()} will see that you cancelled.`, ok: 'Cancel visit', cancel: 'Keep it' });
    if (!ok) return true;
    try {
      await call('cancel', { method: 'POST', body: { id: a.id } });
      toast('Your visit was cancelled.');
    } catch (err) {
      toastError(err);
    }
    return true;
  }
  if (b.dataset.cancelReq) {
    const ok = await confirmDialog({ title: 'Cancel this request?', message: `${biz()} won't schedule it.`, ok: 'Cancel request', cancel: 'Keep it' });
    if (!ok) return true;
    try {
      await call('cancel_request', { method: 'POST', body: { id: Number(b.dataset.cancelReq) } });
      toast('Request cancelled.');
    } catch (err) {
      toastError(err);
    }
    return true;
  }
  if (b.dataset.about) {
    const a = D.appointments.find((x) => x.id === Number(b.dataset.about));
    if (a && !drafts.message) drafts.message = `About my ${a.service_name} on ${fmtDate(a.appt_date, 'dayshort')} (${a.code}): `;
    go('#/messages');
    return true;
  }
  return false;
}

// ---------------------------------------------------------------------------
// Free times picker (booking and changing the time)
// ---------------------------------------------------------------------------

/**
 * Loads free times and draws a row of days plus the times on the chosen day.
 * state: { days, date, time } kept by the caller so a redraw keeps the choice.
 */
async function loadSlots(state, query) {
  state.loading = true;
  state.error = '';
  try {
    const res = await call('slots', { query });
    state.days = res.days;
    if (!state.date || !state.days.some((d) => d.date === state.date)) state.date = state.days[0]?.date || '';
    if (state.time && !state.days.find((d) => d.date === state.date)?.slots.includes(state.time)) state.time = '';
  } catch (err) {
    state.error = err.message;
    state.days = [];
  }
  state.loading = false;
}

function slotPicker(state) {
  if (state.loading) return html`<div class="p-slots-loading" role="status">${icon('clock')}Finding free times…</div>`;
  if (state.error) return html`<p class="form-error">${state.error}</p>`;
  if (!state.days?.length) return html`<div class="p-empty-slots">${icon('calendar')}<p><b>No free times in the next ${plural(S().days_ahead, 'day')}.</b> Send a request instead and ${biz()} will find a time.</p></div>`;
  const day = state.days.find((d) => d.date === state.date) || state.days[0];
  const groups = [
    ['Morning', day.slots.filter((t) => toMin(t) < 720)],
    ['Afternoon', day.slots.filter((t) => toMin(t) >= 720 && toMin(t) < 1020)],
    ['Evening', day.slots.filter((t) => toMin(t) >= 1020)],
  ].filter(([, l]) => l.length);
  return html`<div class="p-days" role="group" aria-label="Day">
      ${state.days.map((d) => html`<button type="button" class="p-day ${d.date === day.date ? 'is-on' : ''}" data-day="${d.date}" aria-pressed="${d.date === day.date}">
        <small>${relWord(d.date) || fmtDate(d.date, 'weekday')}</small><b>${Number(d.date.slice(8))}</b><small>${fmtDate(d.date, 'monthshort')}</small></button>`)}
    </div>
    <p class="p-day-title">${fmtDate(day.date, 'full')}: ${plural(day.slots.length, 'free start time')}</p>
    ${groups.map(([label, list]) => html`<fieldset class="p-times"><legend>${label}</legend>
      <div class="p-time-grid">${list.map((t) => html`<button type="button" class="p-time ${state.time === t && state.date === day.date ? 'is-on' : ''}" data-time="${t}" aria-pressed="${state.time === t && state.date === day.date}">${fmtTime(t)}</button>`)}</div>
    </fieldset>`)}`;
}

/** Click handling for the picker; returns true when it changed something. */
function slotClick(state, e) {
  const d = e.target.closest('[data-day]');
  if (d) {
    state.date = d.dataset.day;
    state.time = '';
    return true;
  }
  const t = e.target.closest('[data-time]');
  if (t) {
    state.time = t.dataset.time;
    return true;
  }
  return false;
}

function openReschedule(a) {
  if (!a) return;
  const st = { days: null, date: a.appt_date, time: '', loading: true };
  openModal({
    title: 'Change the time',
    size: 'md',
    body: html`<p class="muted">${a.service_name}, now ${whenLong(a)}. Pick a new time:</p><div class="p-picker" data-picker></div><div class="form-error" role="alert" hidden></div>`,
    footer: html`<button type="button" class="btn" data-close>Keep current time</button><button type="button" class="btn btn-primary" data-save disabled>Move my visit</button>`,
    onMount: async (el, close) => {
      const host = el.querySelector('[data-picker]');
      const save = el.querySelector('[data-save]');
      const draw = () => {
        setHTML(host, slotPicker(st));
        save.disabled = !st.time;
        save.textContent = st.time ? `Move to ${fmtDate(st.date, 'dayshort')}, ${fmtTime(st.time)}` : 'Move my visit';
      };
      draw();
      await loadSlots(st, { exclude: a.id });
      draw();
      host.addEventListener('click', (e) => {
        if (slotClick(st, e)) {
          const y = host.querySelector('.p-days')?.scrollLeft;
          draw();
          if (y != null && host.querySelector('.p-days')) host.querySelector('.p-days').scrollLeft = y;
        }
      });
      save.addEventListener('click', () => busy(save, async () => {
        try {
          await call('reschedule', { method: 'POST', body: { id: a.id, appt_date: st.date, start_time: st.time } });
          close();
          toast(`Moved to ${fmtDate(st.date, 'dayshort')} at ${fmtTime(st.time)}. ${biz()} will confirm it.`);
        } catch (err) {
          const box = el.querySelector('.form-error');
          box.hidden = false;
          box.textContent = err.message;
          if (err.status === 409) {
            await loadSlots(st, { exclude: a.id });
            draw();
          }
        }
      }));
    },
  });
}

// ---------------------------------------------------------------------------
// Home
// ---------------------------------------------------------------------------

PAGES.home = (main) => {
  const up = upcoming();
  const next = up[0];
  const waiting = waitingRequests();
  const unpaid = D.invoices.filter((i) => i.balance > 0.004);
  const owed = unpaid.reduce((s, i) => s + i.balance, 0);
  const dueUnits = D.equipment.map((e) => ({ e, due: maintenanceDue(e) }))
    .filter((x) => x.due && x.due.days <= 30 && !up.some((a) => a.equipment_id === x.e.id));
  const updates = D.updates.slice(0, 5);
  const s = S();

  setHTML(main, html`<div class="p-page">
    <section class="p-hero">
      <p class="p-hello">${greeting()}, ${firstName()}!</p>
      <h1 tabindex="-1">${next ? (relWord(next.appt_date) ? `Your visit is ${relWord(next.appt_date).toLowerCase()}` : 'Your next visit') : 'What can we fix for you?'}</h1>
      ${s.welcome ? html`<p class="p-welcome">${s.welcome}</p>` : ''}
      <a class="btn p-hero-btn" href="#/book">${icon('plus')}Book a service</a>
    </section>

    ${next ? visitCard(next, { hero: true }) : ''}
    ${up.length > 1 ? html`<a class="p-more" href="#/bookings">${plural(up.length - 1, 'more upcoming visit')}${icon('right')}</a>` : ''}
    ${waiting.map(requestCard)}

    ${unpaid.length ? html`<section class="p-card p-owed">
      <div><p class="p-label">To pay</p><p class="p-big">${money(owed)}</p><p class="muted">${plural(unpaid.length, 'bill')}${unpaid.some((i) => billState(i).tone === 'bad') ? ', some past due' : ''}</p></div>
      <a class="btn btn-primary" href="#/bills">${icon('file')}See bills</a>
    </section>` : ''}

    ${dueUnits.length ? html`<section class="p-card">
      <h2 class="p-h2">${icon('wrench')}Time for a check-up</h2>
      <ul class="p-list">${dueUnits.map(({ e, due }) => html`<li class="p-row">
        <span class="p-cat" data-cat="${e.type === 'other' ? 'other' : e.type}">${icon(EQUIP_TYPES[e.type]?.icon || 'box')}</span>
        <span class="p-row-main"><b>${equipName(e)}</b><small>${due.days < 0 ? `Cleaning was due ${fmtDate(due.due)}` : `Cleaning due ${fmtDate(due.due)}`}</small></span>
        <button type="button" class="btn btn-sm" data-book-eq="${e.id}">Book</button>
      </li>`)}</ul>
    </section>` : ''}

    ${updates.length ? html`<section class="p-card">
      <h2 class="p-h2">${icon('bell')}Latest updates</h2>
      <ol class="p-updates">${updates.map((u) => html`<li><b>${u.text}</b><small>${u.code} · ${stamp(u.at)}</small></li>`)}</ol>
    </section>` : ''}

    <section class="p-card p-contact">
      <h2 class="p-h2">${icon('phone')}Need to talk?</h2>
      <p class="muted">${biz()}${s.business_phone ? ` · ${s.business_phone}` : ''}${s.work_start ? ` · Open ${fmtTime(s.work_start, true)} to ${fmtTime(s.work_end, true)}` : ''}</p>
      ${contactButtons({ compact: true })}
    </section>
  </div>`);

  main.querySelector('.p-page').addEventListener('click', async (e) => {
    if (await onVisitAction(e)) return;
    const b = e.target.closest('[data-book-eq]');
    if (b) {
      const eq = equip(Number(b.dataset.bookEq));
      wiz = newWizard({ eqId: eq.id, cat: 'maintenance' });
      go('#/book');
    }
  });
};

// ---------------------------------------------------------------------------
// Booking wizard
// ---------------------------------------------------------------------------

const STEPS = ['Service', 'Unit', 'Time', 'Details', 'Review'];
let wiz = null;

function newWizard({ eqId = null, cat = '' } = {}) {
  const c = D.customer;
  return {
    step: 0,
    cat,
    service_id: null,
    unit: eqId ? String(eqId) : '',
    new_type: '',
    new_brand: '',
    new_model: '',
    mode: S().booking ? 'slot' : 'request',
    slots: { days: null, date: '', time: '', loading: false, for: null },
    pref_date: '',
    pref_window: 'Any time',
    address: c.address || '',
    landmark: c.landmark || '',
    contact_phone: c.phone || '',
    description: '',
    done: null,
  };
}

const svc = (id) => D.services.find((x) => x.id === id);

function stepValid(w, i) {
  if (i === 0) return !!w.service_id;
  if (i === 1) return w.unit !== '' && (w.unit !== 'new' || !!w.new_type);
  if (i === 2) return w.mode === 'slot' ? !!(w.slots.date && w.slots.time) : true;
  if (i === 3) return w.address.trim() !== '' && w.contact_phone.trim() !== '';
  return true;
}

PAGES.book = (main) => {
  if (!wiz) wiz = newWizard();
  const w = wiz;
  if (w.done) return drawDone(main, w.done);
  if (D.limits && D.limits.open >= D.limits.max_open) {
    setHTML(main, html`<div class="p-page">
      <header class="p-page-head"><h1 tabindex="-1">Book a service</h1></header>
      <div class="p-card p-center">
        <p class="p-empty-title">You have ${D.limits.open} open bookings and requests</p>
        <p class="muted">That's the most you can have online at one time. Message us to add another visit, or cancel one you no longer need.</p>
        <div class="btn-row p-center-row"><a class="btn btn-primary" href="#/messages">${icon('message')}Message us</a><a class="btn" href="#/bookings">See your bookings</a></div>
      </div>
    </div>`);
    return;
  }
  const s = S();

  let body;
  if (w.step === 0) {
    const cats = Object.keys(CATS).filter((k) => D.services.some((x) => x.category === k));
    const list = D.services.filter((x) => !w.cat || x.category === w.cat);
    body = html`<h2 class="p-step-q">What do you need?</h2>
      <div class="chips" role="group" aria-label="Kind of service">
        <button type="button" class="chip" data-cat="" aria-pressed="${!w.cat}">All</button>
        ${cats.map((k) => html`<button type="button" class="chip" data-cat="${k}" aria-pressed="${w.cat === k}">${icon(CATS[k].icon)}${CATS[k].label}</button>`)}
      </div>
      <div class="p-options">${list.map((x) => html`<button type="button" class="p-option ${w.service_id === x.id ? 'is-on' : ''}" data-service="${x.id}" data-cat="${x.category}" aria-pressed="${w.service_id === x.id}">
        <span class="p-cat" data-cat="${x.category}">${icon(CATS[x.category]?.icon || 'wrench')}</span>
        <span class="p-option-main"><b>${x.name}</b>${x.description ? html`<small>${x.description}</small>` : ''}</span>
        <span class="p-option-side"><b>${x.price > 0 ? money(x.price, { cents: false }) : 'Ask us'}</b><small>about ${fmtDuration(x.duration_mins)}</small></span>
      </button>`)}</div>
      <p class="p-fine">Prices are the usual starting price. Your technician tells you before doing any extra work or using parts.</p>`;
  } else if (w.step === 1) {
    const sv = svc(w.service_id);
    const matchType = ['aircon', 'refrigerator', 'waterpump'].includes(sv?.category) ? sv.category : null;
    const units = D.equipment.filter((e) => !matchType || e.type === matchType);
    if (w.unit === 'new' && !w.new_type) w.new_type = matchType || 'aircon';
    body = html`<h2 class="p-step-q">Which unit is it for?</h2>
      <div class="p-options">
        ${units.map((e) => html`<button type="button" class="p-option ${w.unit === String(e.id) ? 'is-on' : ''}" data-unit="${e.id}" aria-pressed="${w.unit === String(e.id)}">
          <span class="p-cat" data-cat="${e.type === 'other' ? 'other' : e.type}">${icon(EQUIP_TYPES[e.type]?.icon || 'box')}</span>
          <span class="p-option-main"><b>${equipName(e)}</b><small>${[EQUIP_TYPES[e.type]?.label, e.capacity, e.last_service_date ? `last serviced ${fmtDate(e.last_service_date)}` : ''].filter(Boolean).join(' · ')}</small></span>
        </button>`)}
        <button type="button" class="p-option ${w.unit === 'new' ? 'is-on' : ''}" data-unit="new" aria-pressed="${w.unit === 'new'}">
          <span class="p-cat" data-cat="other">${icon('plus')}</span>
          <span class="p-option-main"><b>${units.length ? 'A different unit' : 'Tell us about the unit'}</b><small>Type, brand and model if you know them</small></span>
        </button>
        <button type="button" class="p-option ${w.unit === 'none' ? 'is-on' : ''}" data-unit="none" aria-pressed="${w.unit === 'none'}">
          <span class="p-cat" data-cat="other">${icon('alert')}</span>
          <span class="p-option-main"><b>Not sure / skip</b><small>Your technician will check when they arrive</small></span>
        </button>
      </div>
      ${w.unit === 'new' ? html`<div class="p-card p-sub form-grid">
        <label class="field"><span class="field-label">Type</span><select name="new_type" data-w>${Object.entries(EQUIP_TYPES).map(([k, t]) => html`<option value="${k}" ${w.new_type === k ? raw('selected') : ''}>${t.label}</option>`)}</select></label>
        <label class="field"><span class="field-label">Brand <small class="muted">(optional)</small></span><input name="new_brand" data-w value="${w.new_brand}" placeholder="Carrier, Samsung…"></label>
        <label class="field span-2"><span class="field-label">Model or size <small class="muted">(optional)</small></span><input name="new_model" data-w value="${w.new_model}" placeholder="1.5 HP window type"></label>
      </div>` : ''}`;
  } else if (w.step === 2) {
    const sv = svc(w.service_id);
    if (w.mode === 'slot' && (w.slots.for !== w.service_id || !w.slots.days) && !w.slots.loading) {
      w.slots.for = w.service_id;
      loadSlots(w.slots, { service_id: w.service_id }).then(() => { if (currentRoute() === 'book' && wiz === w) render({ keepScroll: true }); });
    }
    const maxDate = addDays(todayISO(), s.days_ahead || 30);
    body = html`<h2 class="p-step-q">When should we come?</h2>
      ${w.mode === 'slot' ? html`<p class="muted p-step-sub">These are free times for a ${fmtDuration(sv?.duration_mins || 60)} visit. Your booking stays pending until ${biz()} confirms it.</p>
        <div class="p-picker" data-picker>${slotPicker(w.slots)}</div>
        <button type="button" class="link p-switch" data-mode="request">None of these work? Ask for another day instead</button>`
      : html`<p class="muted p-step-sub">${s.booking ? 'Tell us the day you prefer and' : 'Pick the day you prefer, and'} ${biz()} will text you a confirmed time.</p>
        <div class="p-card p-sub form-grid">
          <label class="field"><span class="field-label">Preferred day</span><input type="date" name="pref_date" data-w value="${w.pref_date}" min="${todayISO()}" max="${maxDate}"></label>
          <label class="field"><span class="field-label">Time of day</span><select name="pref_window" data-w>${['Any time', 'Morning', 'Afternoon'].map((o) => html`<option ${w.pref_window === o ? raw('selected') : ''}>${o}</option>`)}</select></label>
        </div>
        ${s.booking ? html`<button type="button" class="link p-switch" data-mode="slot">Back to free times</button>` : ''}`}`;
  } else if (w.step === 3) {
    body = html`<h2 class="p-step-q">Where and how do we reach you?</h2>
      <div class="p-card p-sub form-grid">
        <label class="field span-2"><span class="field-label">Address</span><input name="address" data-w value="${w.address}" autocomplete="street-address" required></label>
        <label class="field span-2"><span class="field-label">Landmark</span><input name="landmark" data-w value="${w.landmark}" placeholder="Near the chapel, blue gate, 2nd floor"><span class="field-hint">Helps your technician find your house quickly.</span></label>
        <label class="field span-2"><span class="field-label">Cellphone number for this visit</span><input name="contact_phone" data-w value="${w.contact_phone}" type="tel" inputmode="tel" autocomplete="tel" required></label>
        <label class="field span-2"><span class="field-label">What's the problem? <small class="muted">(optional)</small></span><textarea name="description" data-w rows="3" maxlength="1000" placeholder="Not cooling, leaking water, noisy, won't start…">${w.description}</textarea></label>
      </div>`;
  } else {
    const sv = svc(w.service_id);
    const unit = w.unit === 'none' ? 'Not sure' : w.unit === 'new' ? [EQUIP_TYPES[w.new_type]?.label, w.new_brand, w.new_model].filter(Boolean).join(' ') : equipName(equip(Number(w.unit)));
    const when = w.mode === 'slot'
      ? `${relWord(w.slots.date) ? `${relWord(w.slots.date)}, ` : ''}${fmtDate(w.slots.date, 'full')} at ${fmtTime(w.slots.time)}`
      : `${w.pref_date ? fmtDate(w.pref_date, 'full') : 'Any day'}${w.pref_window !== 'Any time' ? `, ${w.pref_window.toLowerCase()}` : ''} (${biz()} will confirm a time)`;
    body = html`<h2 class="p-step-q">Check and confirm</h2>
      <div class="p-card p-review">
        <dl class="kv">
          <dt>Service</dt><dd><b>${sv?.name}</b>${sv?.price > 0 ? html`<small class="muted"> · from ${money(sv.price, { cents: false })}</small>` : ''}</dd>
          <dt>Unit</dt><dd>${unit}</dd>
          <dt>When</dt><dd>${when}</dd>
          <dt>Address</dt><dd>${w.address}${w.landmark ? html`<small class="muted"> · ${w.landmark}</small>` : ''}</dd>
          <dt>Contact</dt><dd>${w.contact_phone}</dd>
          ${w.description ? html`<dt>Problem</dt><dd>${w.description}</dd>` : ''}
        </dl>
        <div class="p-edit-links"><button type="button" class="link" data-goto="0">Change service</button><button type="button" class="link" data-goto="2">Change time</button><button type="button" class="link" data-goto="3">Change details</button></div>
      </div>
      <div class="form-error" role="alert" hidden data-book-error></div>`;
  }

  const last = w.step === STEPS.length - 1;
  setHTML(main, html`<div class="p-page p-wizard">
    <header class="p-wiz-head">
      <h1 tabindex="-1">Book a service</h1>
      <ol class="p-steps" aria-label="Steps">${STEPS.map((label, i) => html`<li class="${i < w.step ? 'is-done' : ''} ${i === w.step ? 'is-current' : ''}" ${i === w.step ? raw('aria-current="step"') : ''}><span class="sr-only">Step ${i + 1}: </span>${label}</li>`)}</ol>
    </header>
    <form class="p-step" novalidate data-wiz>${body}</form>
    <div class="p-wiz-foot">
      ${w.step > 0 ? html`<button type="button" class="btn" data-back>${icon('left')}Back</button>` : html`<a class="btn btn-ghost" href="#/home">Cancel</a>`}
      <span class="p-wiz-count">Step ${w.step + 1} of ${STEPS.length}</span>
      ${last ? html`<button type="button" class="btn btn-primary" data-submit>${icon('check')}${w.mode === 'slot' ? 'Book this time' : 'Send request'}</button>`
        : html`<button type="button" class="btn btn-primary" data-next ${stepValid(w, w.step) ? '' : 'disabled'}>Next${icon('right')}</button>`}
    </div>
  </div>`);

  const page = main.querySelector('.p-wizard');
  const next = page.querySelector('[data-next]');
  const refreshNext = () => { if (next) next.disabled = !stepValid(w, w.step); };
  const redraw = () => {
    const days = page.querySelector('.p-days');
    const x = days?.scrollLeft;
    render({ keepScroll: true });
    const d2 = main.querySelector('.p-days');
    if (d2 && x != null) d2.scrollLeft = x;
  };

  page.addEventListener('input', (e) => {
    if (!e.target.matches('[data-w]')) return;
    w[e.target.name] = e.target.value;
    refreshNext();
  });
  page.addEventListener('change', (e) => {
    if (!e.target.matches('[data-w]')) return;
    w[e.target.name] = e.target.value;
    refreshNext();
  });
  page.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.cat !== undefined && b.classList.contains('chip')) {
      w.cat = b.dataset.cat;
      redraw();
    } else if (b.dataset.service) {
      w.service_id = Number(b.dataset.service);
      w.cat = w.cat || '';
      w.step = 1;
      render({ focus: true });
    } else if (b.dataset.unit) {
      w.unit = b.dataset.unit;
      if (w.unit !== 'new') {
        w.step = 2;
        render({ focus: true });
      } else {
        redraw();
        main.querySelector('[name="new_brand"]')?.focus();
      }
    } else if (b.dataset.mode) {
      w.mode = b.dataset.mode;
      redraw();
    } else if (w.step === 2 && slotClick(w.slots, e)) {
      redraw();
      if (w.slots.time) main.querySelector('[data-next]')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    } else if (b.dataset.goto) {
      w.step = Number(b.dataset.goto);
      render({ focus: true });
    } else if ('back' in b.dataset) {
      w.step -= 1;
      render({ focus: true });
    } else if ('next' in b.dataset) {
      if (!stepValid(w, w.step)) return;
      w.step += 1;
      render({ focus: true });
    } else if ('submit' in b.dataset) {
      submitBooking(b, page);
    }
  });
  page.querySelector('[data-wiz]').addEventListener('submit', (e) => e.preventDefault());
};

async function submitBooking(btn, page) {
  const w = wiz;
  const body = {
    service_id: w.service_id,
    address: w.address.trim(),
    landmark: w.landmark.trim(),
    contact_phone: w.contact_phone.trim(),
    description: w.description.trim(),
  };
  if (/^\d+$/.test(w.unit)) body.equipment_id = Number(w.unit);
  if (w.unit === 'new') body.new_equipment = { type: w.new_type, brand: w.new_brand.trim(), model: w.new_model.trim() };
  if (w.mode === 'slot') {
    body.appt_date = w.slots.date;
    body.start_time = w.slots.time;
  } else {
    if (w.pref_date) body.preferred_date = w.pref_date;
    body.preferred_window = w.pref_window;
  }
  await busy(btn, async () => {
    try {
      const res = await call('book', { method: 'POST', body });
      w.done = { scheduled: res.scheduled, id: res.id };
      render({ focus: true });
    } catch (err) {
      const box = page.querySelector('[data-book-error]');
      if (err.status === 409 && w.mode === 'slot' && !err.body.limit) {
        // Someone else took that time: send them back to pick another.
        w.slots.time = '';
        w.slots.days = null;
        w.step = 2;
        render({ focus: true });
        toast(err.message, { type: 'error' });
        return;
      }
      if (box) {
        box.hidden = false;
        box.textContent = err.message;
      } else toastError(err);
    }
  });
}

function drawDone(main, done) {
  const a = done.scheduled ? D.appointments.find((x) => x.id === done.id) : null;
  const r = !done.scheduled ? D.requests.find((x) => x.id === done.id) : null;
  setHTML(main, html`<div class="p-page">
    <section class="p-card p-done">
      <span class="p-done-ico">${icon('done')}</span>
      <h1 tabindex="-1">${done.scheduled ? 'Booking received!' : 'Request sent!'}</h1>
      ${a ? html`<p class="p-done-when">${a.service_name}<br><b>${whenLong(a)}</b></p><p class="muted">Reference ${a.code}</p>` : ''}
      ${r ? html`<p class="p-done-when">${r.service_name}</p><p class="muted">Reference ${r.code}</p>` : ''}
      <ol class="p-next-steps">
        <li>${done.scheduled ? `${biz()} checks the booking and confirms it.` : `${biz()} picks a time for you.`}</li>
        <li>You'll see the status change here${S().business_phone ? ', and they may text or call you' : ''}.</li>
        <li>On the day, you can follow your technician: confirmed, on the way, working, done.</li>
      </ol>
      <div class="btn-row p-center-row">
        <a class="btn btn-primary" href="#/bookings">${icon('calendar')}See my bookings</a>
        <button type="button" class="btn" data-again>${icon('plus')}Book another</button>
      </div>
    </section>
  </div>`);
  main.querySelector('[data-again]').addEventListener('click', () => {
    wiz = newWizard();
    render({ focus: true });
  });
}

// ---------------------------------------------------------------------------
// Bookings
// ---------------------------------------------------------------------------

let showAllPast = false;

PAGES.bookings = (main) => {
  const up = upcoming();
  const waiting = waitingRequests();
  const old = past();
  const shown = showAllPast ? old : old.slice(0, 8);
  setHTML(main, html`<div class="p-page">
    <header class="p-page-head"><h1 tabindex="-1">Your bookings</h1><a class="btn btn-primary btn-sm" href="#/book">${icon('plus')}Book</a></header>
    ${up.length || waiting.length ? html`<h2 class="p-section">Coming up</h2>${up.map((a) => visitCard(a))}${waiting.map(requestCard)}`
      : html`<div class="p-card p-center"><p class="p-empty-title">No visits booked</p><p class="muted">Book a service and it will show up here with live updates.</p><a class="btn btn-primary" href="#/book">${icon('plus')}Book a service</a></div>`}
    ${old.length ? html`<h2 class="p-section">History</h2>
      <ul class="p-card p-list p-history">${shown.map((a) => html`<li class="p-row">
        <span class="p-date"><b>${Number(a.appt_date.slice(8))}</b><small>${fmtDate(a.appt_date, 'monthshort')} ${a.appt_date.slice(0, 4)}</small></span>
        <span class="p-row-main"><b>${a.service_name}</b><small>${a.code}${a.brand_model ? ` · ${a.brand_model}` : ''}</small>${a.repair_notes && a.status === 'Completed' ? html`<small class="p-notes">${a.repair_notes}</small>` : ''}</span>
        ${statusBadge(a.status)}
      </li>`)}</ul>
      ${old.length > shown.length ? html`<button type="button" class="btn btn-ghost btn-block" data-all>Show all ${old.length}</button>` : ''}` : ''}
  </div>`);
  main.querySelector('.p-page').addEventListener('click', async (e) => {
    if (await onVisitAction(e)) return;
    if (e.target.closest('[data-all]')) {
      showAllPast = true;
      render({ keepScroll: true });
    }
  });
};

// ---------------------------------------------------------------------------
// Bills
// ---------------------------------------------------------------------------

PAGES.bills = (main) => {
  const owed = D.invoices.reduce((s, i) => s + Math.max(0, i.balance), 0);
  setHTML(main, html`<div class="p-page">
    <header class="p-page-head"><h1 tabindex="-1">Your bills</h1></header>
    ${owed > 0.004 ? html`<section class="p-card p-owed"><div><p class="p-label">Total to pay</p><p class="p-big">${money(owed)}</p></div>
      ${S().payment_info ? html`<div class="p-payinfo"><p class="p-label">How to pay</p><p>${S().payment_info}</p></div>` : ''}</section>` : ''}
    ${D.invoices.length ? html`<ul class="p-bills">${D.invoices.map((i) => {
      const st = billState(i);
      return html`<li><button type="button" class="p-card p-bill" data-bill="${i.id}">
        <span class="p-bill-main"><b>${i.code}</b><small>${fmtDate(i.invoice_date)}${i.due_date && i.balance > 0.004 ? ` · due ${fmtDate(i.due_date)}` : ''}</small></span>
        <span class="p-bill-side"><b>${money(i.total)}</b>${i.balance > 0.004 && i.balance < i.total ? html`<small>${money(i.balance)} left</small>` : ''}${pill(st.label, st.tone)}</span>
        ${icon('right')}
      </button></li>`;
    })}</ul>` : html`<div class="p-card p-center"><p class="p-empty-title">No bills yet</p><p class="muted">After a visit, your bill shows up here.</p></div>`}
  </div>`);
  main.querySelector('.p-page').addEventListener('click', (e) => {
    const b = e.target.closest('[data-bill]');
    if (b) openBill(Number(b.dataset.bill));
  });
};

function openBill(id, { pay = false } = {}) {
  const inv = D.invoices.find((i) => i.id === id);
  if (!inv) return;
  const st = billState(inv);
  const notices = D.messages.filter((m) => m.kind === 'payment' && m.invoice_id === inv.id);
  const s = S();
  openModal({
    title: `Bill ${inv.code}`,
    size: 'md',
    body: html`<div class="p-bill-detail">
      <p class="p-bill-meta">${pill(st.label, st.tone)} <span class="muted">${fmtDate(inv.invoice_date, 'long')}${inv.due_date ? ` · due ${fmtDate(inv.due_date)}` : ''}</span></p>
      <table class="p-items"><thead><tr><th scope="col">Item</th><th scope="col" class="num">Amount</th></tr></thead>
        <tbody>${inv.items.map((it) => html`<tr><td>${it.description}${it.qty !== 1 ? html`<small> × ${it.qty} at ${money(it.unit_price)}</small>` : ''}</td><td class="num">${money(it.qty * it.unit_price)}</td></tr>`)}</tbody>
        <tfoot>
          ${inv.discount > 0 ? html`<tr><td>Discount</td><td class="num">−${money(inv.discount)}</td></tr>` : ''}
          <tr class="is-total"><td>Total</td><td class="num">${money(inv.total)}</td></tr>
          ${inv.payments.map((p) => html`<tr><td>Paid ${fmtDate(p.pay_date)} · ${p.method}</td><td class="num">−${money(p.amount)}</td></tr>`)}
          <tr class="is-balance"><td>Left to pay</td><td class="num">${money(Math.max(0, inv.balance))}</td></tr>
        </tfoot>
      </table>
      ${inv.notes ? html`<p class="p-fine">${inv.notes}</p>` : ''}
      ${notices.length ? html`<div class="p-notices"><p class="p-label">You told us</p>${notices.map((m) => html`<p>${icon('paid')}${money(m.amount)} by ${m.method}${m.reference ? ` (ref ${m.reference})` : ''} · ${stamp(m.created_at)}</p>`)}
        ${inv.balance > 0.004 ? html`<p class="p-fine">${biz()} updates the bill once they've checked your payment.</p>` : ''}</div>` : ''}
      ${inv.balance > 0.004 ? html`
        ${s.payment_info ? html`<div class="p-payinfo"><p class="p-label">How to pay</p><p>${s.payment_info}</p></div>` : ''}
        <form class="p-payform" data-payform ${pay ? '' : 'hidden'} novalidate>
          <h3>Tell ${biz()} you paid</h3>
          <div class="form-error" role="alert" hidden></div>
          <div class="form-grid">
            <label class="field"><span class="field-label">Amount paid</span><input name="amount" type="number" inputmode="decimal" min="1" step="0.01" value="${inv.balance.toFixed(2)}" required></label>
            <label class="field"><span class="field-label">Paid by</span><select name="method">${PAY_METHODS.map((m) => html`<option ${m === 'GCash' ? raw('selected') : ''}>${m}</option>`)}</select></label>
            <label class="field span-2"><span class="field-label">Reference number <small class="muted">(optional)</small></span><input name="reference" maxlength="80" autocomplete="off" placeholder="From your GCash, Maya or bank receipt"></label>
            <label class="field span-2"><span class="field-label">Note <small class="muted">(optional)</small></span><input name="body" maxlength="500"></label>
          </div>
        </form>` : ''}
    </div>`,
    footer: inv.balance > 0.004
      ? html`<button type="button" class="btn" data-close>Close</button><button type="button" class="btn btn-primary" data-paid>${icon('paid')}${pay ? 'Send' : 'I\'ve paid'}</button>`
      : html`<button type="button" class="btn btn-primary" data-close>Close</button>`,
    onMount: (el, close) => {
      const form = el.querySelector('[data-payform]');
      const btn = el.querySelector('[data-paid]');
      btn?.addEventListener('click', () => {
        if (form.hidden) {
          form.hidden = false;
          btn.innerHTML = `${icon('paid')}Send`;
          form.elements.amount.focus();
          form.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
          return;
        }
        busy(btn, async () => {
          clearErrors(form);
          const v = formValues(form);
          if (!(Number(v.amount) > 0)) {
            showError(form, { message: 'Enter the amount you paid.', body: { field: 'amount' } });
            return;
          }
          try {
            await call('message', { method: 'POST', body: { kind: 'payment', invoice_id: inv.id, amount: Number(v.amount), method: v.method, reference: v.reference.trim(), body: v.body.trim() } });
            close();
            toast(`Thanks! ${biz()} will check your payment and update the bill.`);
          } catch (err) {
            showError(form, err);
          }
        });
      });
    },
  });
}

// ---------------------------------------------------------------------------
// Messages
// ---------------------------------------------------------------------------

PAGES.messages = (main) => {
  document.body.classList.add('is-chat');
  const s = S();
  const msgs = D.messages;
  const prevFocus = document.activeElement?.id === 'p-reply';
  setHTML(main, html`<div class="p-page p-chat">
    <header class="p-chat-head">
      <span class="p-logo">${icon('logo')}</span>
      <div><h1 tabindex="-1">${biz()}</h1><small>Usually replies during work hours${s.work_start ? `, ${fmtTime(s.work_start, true)} to ${fmtTime(s.work_end, true)}` : ''}</small></div>
      ${s.business_phone ? html`<a class="icon-btn" href="${telHref(s.business_phone)}" aria-label="Call ${biz()}">${icon('phone')}</a>` : ''}
    </header>
    ${msgs.length ? html`<ol class="thread" data-thread>${msgs.map((m) => {
      const mine = m.sender === 'client';
      if (m.kind === 'payment') {
        const inv = D.invoices.find((i) => i.id === m.invoice_id);
        const extra = m.body.includes('\n') ? m.body.slice(m.body.indexOf('\n') + 1) : '';
        return html`<li class="msg msg-pay is-mine"><div class="msg-card">
          <p class="msg-pay-title">${icon('paid')}You paid</p>
          <p class="msg-pay-amount">${money(m.amount)} <span>by ${m.method}</span></p>
          <dl class="kv"><dt>Bill</dt><dd>${inv?.code ?? 'Bill'}</dd>${m.reference ? html`<dt>Reference</dt><dd>${m.reference}</dd>` : ''}</dl>
          ${extra ? html`<p class="msg-text">${extra}</p>` : ''}
        </div><time>${stamp(m.created_at)}</time></li>`;
      }
      return html`<li class="msg ${mine ? 'is-mine' : ''}"><p class="msg-text">${m.body}</p><time>${stamp(m.created_at)}</time></li>`;
    })}</ol>`
    : html`<div class="thread-empty">${icon('message')}<p>Ask anything: prices, a problem with your unit, or a change to your visit. ${biz()} replies here.</p></div>`}
    <form class="composer" data-composer>
      <label class="sr-only" for="p-reply">Message to ${biz()}</label>
      <textarea id="p-reply" name="body" rows="1" maxlength="2000" placeholder="Write a message"></textarea>
      <button type="submit" class="btn btn-primary composer-send" aria-label="Send">${icon('send')}<span>Send</span></button>
    </form>
  </div>`);

  const thread = main.querySelector('[data-thread]');
  if (thread) thread.scrollTop = thread.scrollHeight;
  if (unreadFromBusiness()) call('read', { method: 'POST', body: {} }).catch(() => {});

  const form = main.querySelector('[data-composer]');
  const ta = form.elements.body;
  ta.value = drafts.message;
  const grow = () => {
    ta.style.height = 'auto';
    ta.style.height = `${Math.min(ta.scrollHeight, 160)}px`;
    ta.classList.toggle('is-tall', ta.scrollHeight > 160);
  };
  grow();
  ta.addEventListener('input', () => {
    drafts.message = ta.value;
    grow();
  });
  const send = () => {
    const body = ta.value.trim();
    if (!body) {
      ta.focus();
      return;
    }
    busy(form.querySelector('[type=submit]'), async () => {
      drafts.message = '';
      try {
        await call('message', { method: 'POST', body: { body } });
        document.getElementById('p-reply')?.focus();
      } catch (err) {
        drafts.message = body;
        toastError(err);
      }
    });
  };
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    send();
  });
  ta.addEventListener('keydown', (e) => {
    // On a computer Enter sends; on phones the Enter key adds a line and the Send button sends.
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && window.matchMedia('(pointer: fine)').matches) {
      e.preventDefault();
      send();
    }
  });
  if (prevFocus || drafts.message) {
    ta.focus({ preventScroll: true });
    ta.setSelectionRange(ta.value.length, ta.value.length);
  }
};

// ---------------------------------------------------------------------------
// Account
// ---------------------------------------------------------------------------

PAGES.account = (main) => {
  const c = D.customer;
  setHTML(main, html`<div class="p-page">
    <header class="p-page-head"><h1 tabindex="-1">Your account</h1><button type="button" class="btn btn-sm btn-ghost" data-signout>${icon('logout')}Sign out</button></header>

    <form class="p-card" data-profile novalidate>
      <h2 class="p-h2">${icon('user')}Your details</h2>
      <div class="form-error" role="alert" hidden></div>
      <div class="form-grid">
        <label class="field span-2"><span class="field-label">Full name</span><input name="name" value="${c.name}" autocomplete="name" required></label>
        <label class="field"><span class="field-label">Cellphone number</span><input name="phone" value="${c.phone}" type="tel" inputmode="tel" autocomplete="tel" required><span class="field-hint">You sign in with this number.</span></label>
        <label class="field"><span class="field-label">Email <small class="muted">(optional)</small></span><input name="email" value="${c.email}" type="email" autocomplete="email"></label>
        <label class="field span-2"><span class="field-label">Home address</span><input name="address" value="${c.address}" autocomplete="street-address" required></label>
        <label class="field span-2"><span class="field-label">Landmark</span><input name="landmark" value="${c.landmark}" placeholder="Near the chapel, blue gate"></label>
      </div>
      <div class="btn-row"><button type="submit" class="btn btn-primary">Save details</button></div>
    </form>

    <section class="p-card">
      <h2 class="p-h2">${icon('unit')}Your units</h2>
      ${D.equipment.length ? html`<ul class="p-list">${D.equipment.map((e) => {
        const due = maintenanceDue(e);
        const w = D.warranties.find((x) => x.equipment_id === e.id && x.end_date >= todayISO());
        return html`<li class="p-row">
          <span class="p-cat" data-cat="${e.type === 'other' ? 'other' : e.type}">${icon(EQUIP_TYPES[e.type]?.icon || 'box')}</span>
          <span class="p-row-main"><b>${equipName(e)}</b>
            <small>${[EQUIP_TYPES[e.type]?.label, e.capacity, e.last_service_date ? `last serviced ${fmtDate(e.last_service_date)}` : ''].filter(Boolean).join(' · ')}</small>
            ${due ? html`<small class="${due.days < 0 ? 't-bad' : due.days <= 30 ? 't-warn' : ''}">Next cleaning ${due.days < 0 ? 'was due' : 'due'} ${fmtDate(due.due)}</small>` : ''}
            ${w ? html`<small class="t-good">${icon('shield')}Warranty until ${fmtDate(w.end_date)}${w.coverage ? `: ${w.coverage}` : ''}</small>` : ''}
          </span>
        </li>`;
      })}</ul>` : html`<p class="muted">Units you book service for are saved here.</p>`}
    </section>

    <form class="p-card" data-password novalidate>
      <h2 class="p-h2">${icon('lock')}Change password</h2>
      <div class="form-error" role="alert" hidden></div>
      <input type="text" name="username" value="${c.phone}" autocomplete="username" hidden aria-hidden="true" readonly>
      <div class="form-grid">
        ${pwField('current', 'Current password', 'current-password')}
        ${pwField('new', 'New password', 'new-password')}
      </div>
      <div class="btn-row"><button type="submit" class="btn">Change password</button></div>
    </form>

    <section class="p-card p-contact">
      <h2 class="p-h2">${icon('phone')}${biz()}</h2>
      ${S().business_address ? html`<p class="muted">${S().business_address}</p>` : ''}
      ${contactButtons({ compact: true })}
    </section>
  </div>`);

  const page = main.querySelector('.p-page');
  wirePwToggles(page);
  page.querySelector('[data-signout]').addEventListener('click', async () => {
    try {
      await call('logout', { method: 'POST', body: {} });
    } catch { /* signed out anyway */ }
    D = null;
    lastSig = '';
    wiz = null;
    drafts.message = '';
    go('#/signin');
  });
  const prof = page.querySelector('[data-profile]');
  prof.addEventListener('submit', (e) => {
    e.preventDefault();
    busy(prof.querySelector('[type=submit]'), async () => {
      clearErrors(prof);
      try {
        await call('profile', { method: 'POST', body: formValues(prof) });
        toast('Your details are saved.');
      } catch (err) {
        showError(prof, err);
      }
    });
  });
  const pw = page.querySelector('[data-password]');
  pw.addEventListener('submit', (e) => {
    e.preventDefault();
    busy(pw.querySelector('[type=submit]'), async () => {
      clearErrors(pw);
      const v = formValues(pw);
      try {
        await call('password', { method: 'POST', body: { current: v.current, new: v.new } });
        pw.reset();
        toast('Password changed.');
      } catch (err) {
        showError(pw, err);
      }
    });
  });
};

// ---------------------------------------------------------------------------
// Staying up to date
// ---------------------------------------------------------------------------

let pollTimer = null;
let tick = 0;

function quietToRefresh() {
  if (!D || document.visibilityState !== 'visible' || isIdle()) return false;
  if (document.documentElement.classList.contains('has-overlay')) return false;
  if (currentRoute() === 'book') return false; // never shuffle the booking wizard
  const el = document.activeElement;
  if (el && /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) && el.id !== 'p-reply') return false;
  return true;
}

function startPolling() {
  clearInterval(pollTimer);
  pollTimer = setInterval(() => {
    tick += 1;
    // Every 15 seconds while chatting, otherwise every minute.
    if (currentRoute() !== 'messages' && tick % 4 !== 0) return;
    if (quietToRefresh()) call('me').catch(() => {});
  }, 15000);
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && D && Date.now() - lastSync > 30000 && quietToRefresh()) call('me').catch(() => {});
});
// Checks pause while the page sits untouched; catch up on the first tap afterwards.
onWake(() => {
  if (quietToRefresh()) call('me').catch(() => {});
});

// ---------------------------------------------------------------------------
// Start
// ---------------------------------------------------------------------------

async function start() {
  try {
    await loadStatus();
  } catch {
    status = { installed: true, enabled: true, unavailable: true };
    return render();
  }
  if (status.signed_in) {
    try {
      await call('me');
      startPolling();
    } catch {
      D = null;
    }
  }
  render({ focus: false });
}

start();
