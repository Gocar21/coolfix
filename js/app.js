// Starts CoolFix: checks the database, signs in, draws the shell and routes between pages.
import { api, db, all, get, onChange, onAuthLost, setCsrf, settings } from './api.js';
import { html, raw, icon, setHTML, norm, fmtDate, fmtTime, money, debounce, todayISO, isIdle, onWake } from './util.js';
import { apptHeadline, customerName, equipLabel, invoiceTotals, statusBadge, isLowStock } from './model.js';
import { renderSetup, renderLogin, renderDbError } from './auth.js';
import { currentRoute, navigate } from './router.js';
import { openAppointmentForm } from './appointment-form.js';
import { openAppointmentPanel } from './appointment-panel.js';
import { computeNotifications, markNotes, NOTE_TYPES, startReminderTicker } from './notify.js';
import { toast, toastError, closeAllLayers, popover } from './ui.js';

import * as dashboard from './views/dashboard.js';
import * as calendar from './views/calendar.js';
import * as daily from './views/daily.js';
import * as customers from './views/customers.js';
import * as equipment from './views/equipment.js';
import * as requests from './views/requests.js';
import * as jobs from './views/jobs.js';
import * as services from './views/services.js';
import * as inventory from './views/inventory.js';
import * as billing from './views/billing.js';
import * as payments from './views/payments.js';
import * as expenses from './views/expenses.js';
import * as warranties from './views/warranties.js';
import * as reports from './views/reports.js';
import * as notifications from './views/notifications.js';
import * as messages from './views/messages.js';
import * as settingsView from './views/settings.js';

const NAV = [
  { group: 'Main', items: [
    ['dashboard', 'Dashboard', 'grid', dashboard],
    ['calendar', 'Calendar', 'calendar', calendar],
    ['daily', 'Daily Schedule', 'day', daily],
    ['customers', 'Customers', 'users', customers],
    ['equipment', 'Equipment', 'unit', equipment],
    ['requests', 'Service Requests', 'clipboard', requests],
    ['jobs', 'Job Orders', 'ticket', jobs],
  ] },
  { group: 'Business', items: [
    ['services', 'Services & Pricing', 'tag', services],
    ['inventory', 'Inventory', 'box', inventory],
    ['billing', 'Quotations & Invoices', 'file', billing],
    ['payments', 'Payments', 'wallet', payments],
    ['expenses', 'Expenses', 'receipt', expenses],
    ['warranties', 'Warranties', 'shield', warranties],
    ['reports', 'Reports', 'chart', reports],
  ] },
  { group: 'System', items: [
    ['messages', 'Messages', 'message', messages],
    ['notifications', 'Notifications', 'bell', notifications],
    ['settings', 'Settings', 'sliders', settingsView],
  ] },
];
const ROUTES = Object.fromEntries(NAV.flatMap((g) => g.items.map(([k, label, ic, mod]) => [k, { label, mod }])));

const root = document.getElementById('root');
let cleanup = null;
let ticker = null;
let shellReady = false;

// ---------------------------------------------------------------------------
// Start-up
// ---------------------------------------------------------------------------

async function boot() {
  let status;
  try {
    status = await api('status');
  } catch (err) {
    return renderDbError(root, err.message, boot);
  }
  setCsrf(status.csrf);
  if (status.db_error) return renderDbError(root, status.db_error, boot, status.hosted);
  if (!status.installed) return renderSetup(root, boot, status);
  if (!status.owner) return renderLogin(root, status.business_name, boot);
  try {
    await api('bootstrap');
  } catch (err) {
    if (err.status === 401) return boot();
    return renderDbError(root, err.message, boot);
  }
  startApp();
}

function startApp() {
  shellReady = false;
  renderShell();
  shellReady = true;
  route();
  openFromHash();
  registerWorker();
  clearInterval(ticker);
  ticker = startReminderTicker(openAppointmentPanel);
  lastSync = Date.now();
  shownDay = todayISO();
}

// Keep the screen current: redraw when the date changes (app left open overnight), fetch fresh
// data when you come back to the tab, and check every so often for new online bookings and
// customer messages. A cheap "pulse" says whether anything changed before loading everything.
let lastSync = 0;
let shownDay = todayISO();
const maxId = (list) => list.reduce((m, r) => Math.max(m, r.id), 0);

async function resync({ announce = true } = {}) {
  if (!shellReady || !db.data) return;
  lastSync = Date.now();
  const before = { msg: maxId(all('messages')), act: maxId(all('activity')) };
  try {
    await api('bootstrap');
  } catch {
    return;
  }
  if (announce) announceClientNews(before);
}

/** Is the owner typing in the page right now? Then don't redraw it under their fingers. */
function typingInPage() {
  const el = document.activeElement;
  if (!el || el.id === 'reply') return false;
  return /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) && !!root.querySelector('#main')?.contains(el);
}

async function pulse() {
  if (!shellReady || !db.data || document.visibilityState !== 'visible' || isIdle()) return;
  if (document.documentElement.classList.contains('has-overlay') || typingInPage()) return;
  try {
    const res = await api('pulse');
    if (res.sig && res.sig !== db.data.sig) await resync();
  } catch { /* offline for a moment; try again next time */ }
}

/** Small pop-ups for things customers just did in the portal. */
function announceClientNews(before) {
  const news = [];
  const newMsgs = all('messages').filter((m) => m.id > before.msg && m.sender === 'client');
  for (const cid of new Set(newMsgs.map((m) => m.customer_id))) {
    const mine = newMsgs.filter((m) => m.customer_id === cid);
    const paid = mine.find((m) => m.kind === 'payment');
    news.push({
      text: paid ? `${customerName(cid)} says they paid ${money(paid.amount)} by ${paid.method}.` : `New message from ${customerName(cid)}.`,
      label: 'Open chat',
      fn: () => messages.openConversation(cid),
    });
  }
  for (const l of all('activity').filter((x) => x.id > before.act)) {
    if (l.action === 'client_booked') {
      const a = get('appointments', l.entity_id);
      if (a) news.push({ text: `New online booking: ${customerName(a.customer_id)}, ${a.service_name}, ${fmtDate(a.appt_date, 'dayshort')} at ${fmtTime(a.start_time)}.`, label: 'Open', fn: () => openAppointmentPanel(a.id) });
    } else if (l.action === 'client_request') {
      const r = get('requests', l.entity_id);
      if (r) news.push({ text: `New service request from ${customerName(r.customer_id)}: ${r.service_name}.`, label: 'Open', fn: () => requests.openRequestForm(r) });
    } else if (l.action === 'client_reschedule') {
      const a = get('appointments', l.entity_id);
      if (a) news.push({ text: `${customerName(a.customer_id)} moved their booking to ${fmtDate(a.appt_date, 'dayshort')} at ${fmtTime(a.start_time)}.`, label: 'Open', fn: () => openAppointmentPanel(a.id) });
    } else if (l.action === 'client_cancel' && l.entity === 'appointment') {
      const a = get('appointments', l.entity_id);
      if (a) news.push({ text: `${customerName(a.customer_id)} cancelled their ${fmtDate(a.appt_date, 'dayshort')} booking.`, label: 'Open', fn: () => openAppointmentPanel(a.id) });
    } else if (l.action === 'client_signup') {
      const c = get('customers', l.entity_id);
      if (c) news.push({ text: `${c.name} created an online account.`, label: 'Open', fn: () => customers.openCustomerPanel(c.id) });
    }
  }
  news.slice(0, 3).forEach((n) => toast(n.text, { type: 'info', timeout: 12000, action: { label: n.label, fn: n.fn } }));
  if (news.length > 3) toast(`And ${news.length - 3} more updates from customers. See Notifications.`, { type: 'info', timeout: 12000 });
}

setInterval(() => {
  if (shellReady && todayISO() !== shownDay) {
    shownDay = todayISO();
    resync({ announce: false });
  }
}, 60000);
// Every 30 seconds, or every 10 while a chat is open. Paused while nobody uses the page;
// the first tap or key afterwards checks right away and shows what came in meanwhile.
onWake(() => pulse());
let pulseTick = 0;
setInterval(() => {
  pulseTick += 1;
  if (currentRoute() === 'messages' || pulseTick % 3 === 0) pulse();
}, 10000);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && Date.now() - lastSync > 60000) resync();
});
window.addEventListener('coolfix:rerender', () => route({ keepScroll: true }));

onAuthLost(() => {
  closeAllLayers();
  shellReady = false;
  cleanup?.();
  cleanup = null;
  toast('Your session ended. Sign in again.', { type: 'info' });
  boot();
});

window.addEventListener('coolfix:logout', async () => {
  try {
    await api('logout', { method: 'POST', body: {} });
  } catch (err) {
    toastError(err);
  }
  closeAllLayers();
  cleanup?.();
  cleanup = null;
  shellReady = false;
  clearInterval(ticker);
  db.data = null;
  location.hash = '#/dashboard';
  boot();
});

// ---------------------------------------------------------------------------
// Shell
// ---------------------------------------------------------------------------

function renderShell() {
  const s = settings();
  const owner = db.data.owner;
  setHTML(root, html`<div class="app">
    <a class="skip" href="#main">Skip to content</a>
    <aside class="sidebar" id="sidebar" aria-label="Main navigation">
      <div class="sb-brand">
        <span class="sb-logo">${icon('logo')}</span>
        <span class="sb-name"><b>CoolFix</b><small>${s.business_name}</small></span>
        <button type="button" class="icon-btn sb-close" data-sb-close aria-label="Close menu">${icon('x')}</button>
      </div>
      <nav class="sb-nav">
        <span class="sb-glow" aria-hidden="true"></span>
        ${NAV.map((g) => html`<div class="sb-group">
        <p class="sb-label">${g.group}</p>
        <ul>${g.items.map(([k, label, ic]) => html`<li><a class="sb-link" href="#/${k}" data-route="${k}" data-tip="${label}">${icon(ic)}<span class="sb-text">${label}</span><span class="sb-badge" data-badge="${k}" hidden></span></a></li>`)}</ul>
      </div>`)}</nav>
      <div class="sb-foot">
        <span class="sb-avatar" aria-hidden="true">${(owner?.name || '?').trim().charAt(0).toUpperCase()}</span>
        <span class="sb-who"><b>${owner?.name}</b><small>Owner</small></span>
        <button type="button" class="icon-btn" data-logout aria-label="Sign out" data-tip="Sign out">${icon('logout')}</button>
      </div>
      <button type="button" class="sb-toggle" data-sb-toggle aria-controls="sidebar">${icon('left')}</button>
    </aside>
    <div class="sb-scrim" data-sb-close></div>
    <div class="workspace">
     <div class="sheet">
      <header class="topbar">
        <button type="button" class="icon-btn tb-menu" data-sb-open aria-label="Open menu" aria-controls="sidebar">${icon('menu')}</button>
        <div class="tb-search" role="search">
          ${icon('search')}
          <input type="search" id="global-search" placeholder="Search customers, jobs, invoices…" aria-label="Search everything" autocomplete="off">
          <kbd class="tb-kbd" aria-hidden="true">/</kbd>
          <div class="pop gs-pop" hidden></div>
        </div>
        <div class="tb-actions">
          <button type="button" class="btn btn-primary tb-add" data-quick-add>${icon('plus')}<span>New appointment</span></button>
          <div class="pop-wrap">
            <button type="button" class="icon-btn tb-bell" data-bell aria-label="Notifications" aria-expanded="false" aria-haspopup="true">${icon('bell')}<span class="bell-count" hidden></span></button>
            <div class="pop bell-pop" hidden></div>
          </div>
        </div>
      </header>
      <main id="main" class="main" tabindex="-1"></main>
     </div>
    </div>
    <button type="button" class="fab" data-quick-add aria-label="New appointment">${icon('plus')}</button>
  </div>`);

  const app = root.querySelector('.app');
  app.addEventListener('click', (e) => {
    if (e.target.closest('[data-quick-add]')) openAppointmentForm({});
    if (e.target.closest('[data-sb-open]')) toggleSidebar(true);
    if (e.target.closest('[data-sb-close]') || e.target.closest('.sb-link')) toggleSidebar(false);
    if (e.target.closest('[data-sb-toggle]')) setCollapsed(!isCollapsed());
    if (e.target.closest('[data-logout]')) window.dispatchEvent(new CustomEvent('coolfix:logout'));
  });
  wireSearch(app);
  wireBell(app);
  wireSidebarTips(app.querySelector('.sidebar'));
  setCollapsed(isCollapsed(), { instant: true });
  updateBadges();
}

function toggleSidebar(open) {
  document.documentElement.classList.toggle('sb-open', open);
  if (open) root.querySelector('.sb-link.is-active, .sb-link')?.focus();
}

// Collapsible sidebar (desktop): full menu or an icon rail, remembered on this computer.
const SB_KEY = 'coolfix:sidebar';
const desktop = () => window.matchMedia('(min-width: 1081px)').matches;
const isCollapsed = () => document.documentElement.classList.contains('sb-collapsed');

function setCollapsed(on, { instant = false } = {}) {
  document.documentElement.classList.toggle('sb-collapsed', on);
  try { localStorage.setItem(SB_KEY, on ? 'collapsed' : 'open'); } catch { /* private mode */ }
  const btn = root.querySelector('[data-sb-toggle]');
  if (btn) {
    const label = on ? 'Expand menu' : 'Collapse menu';
    btn.setAttribute('aria-label', label);
    btn.setAttribute('aria-expanded', String(!on));
    btn.dataset.tip = label;
  }
  hideTip();
  positionGlow({ instant });
  // Follow the width animation so the glow lands on the resized link.
  if (!instant) {
    const sb = root.querySelector('.sidebar');
    const done = () => positionGlow();
    sb?.addEventListener('transitionend', done, { once: true });
    setTimeout(done, 420);
  }
}

/** Moves the glowing pill behind the active sidebar link. */
function positionGlow({ instant = false } = {}) {
  const glow = root.querySelector('.sb-glow');
  if (!glow) return;
  const a = root.querySelector('.sb-link.is-active');
  if (!a) {
    glow.style.opacity = '0';
    return;
  }
  glow.classList.toggle('is-instant', instant);
  glow.style.opacity = '1';
  glow.style.width = `${a.offsetWidth}px`;
  glow.style.height = `${a.offsetHeight}px`;
  glow.style.transform = `translate(${a.offsetLeft}px, ${a.offsetTop}px)`;
  if (instant) requestAnimationFrame(() => glow.classList.remove('is-instant'));
}

// Labels for the icon rail, shown beside the link on hover or keyboard focus.
let tipEl = null;
function hideTip() {
  if (tipEl) tipEl.hidden = true;
}
function wireSidebarTips(sb) {
  if (!sb) return;
  if (!tipEl) {
    tipEl = document.createElement('div');
    tipEl.className = 'sb-tip';
    tipEl.setAttribute('aria-hidden', 'true');
    tipEl.hidden = true;
    document.body.appendChild(tipEl);
  }
  const show = (e) => {
    const t = e.target.closest('[data-tip]');
    if (!t || !sb.contains(t) || !desktop() || (!isCollapsed() && !t.matches('[data-sb-toggle]'))) return;
    const r = t.getBoundingClientRect();
    tipEl.textContent = t.dataset.tip;
    tipEl.style.left = `${r.right + 14}px`;
    tipEl.style.top = `${r.top + r.height / 2}px`;
    tipEl.hidden = false;
  };
  sb.addEventListener('pointerover', show);
  sb.addEventListener('focusin', show);
  sb.addEventListener('pointerout', (e) => { if (!sb.contains(e.relatedTarget) || !e.relatedTarget?.closest('[data-tip]')) hideTip(); });
  sb.addEventListener('focusout', hideTip);
  sb.querySelector('.sb-nav')?.addEventListener('scroll', hideTip, { passive: true });
}

window.addEventListener('resize', debounce(() => positionGlow({ instant: true }), 100));

function updateBadges() {
  if (!shellReadyEl()) return;
  const notes = computeNotifications();
  const unread = notes.filter((n) => !n.read).length;
  const bell = root.querySelector('.bell-count');
  bell.hidden = !unread;
  bell.textContent = unread > 99 ? '99+' : String(unread);
  root.querySelector('[data-bell]').setAttribute('aria-label', unread ? `Notifications, ${unread} unread` : 'Notifications');
  const counts = {
    requests: all('requests').filter((r) => r.status === 'Pending').length,
    notifications: unread,
    inventory: all('inventory').filter(isLowStock).length,
    messages: messages.unreadCount(),
  };
  root.querySelectorAll('[data-badge]').forEach((b) => {
    const n = counts[b.dataset.badge] || 0;
    b.hidden = !n;
    b.textContent = String(n);
  });
}

const shellReadyEl = () => root.querySelector('.app');

// ---------------------------------------------------------------------------
// Global search
// ---------------------------------------------------------------------------

function searchAll(q) {
  const words = norm(q).split(/\s+/).filter(Boolean);
  const hit = (text) => {
    const h = norm(text);
    return words.every((w) => h.includes(w));
  };
  const out = [];
  const take = (group, list, max = 5) => { if (list.length) out.push({ group, list: list.slice(0, max), more: list.length - max }); };
  take('Customers', all('customers').filter((c) => hit([c.name, c.phone, c.email, c.address, c.landmark, c.code].join(' '))).map((c) => ({
    kind: 'customer', id: c.id, title: c.name, sub: [c.phone, c.address].filter(Boolean).join(', '), ic: 'user',
  })));
  const appts = all('appointments').filter((a) => hit([a.code, a.service_name, a.title, a.address, a.brand_model, a.kind === 'service' ? customerName(a.customer_id) : ''].join(' ')))
    .sort((x, y) => y.appt_date.localeCompare(x.appt_date));
  take('Appointments', appts.map((a) => ({
    kind: 'appt', id: a.id, title: `${apptHeadline(a)}: ${a.kind === 'service' ? a.service_name : ''}`.replace(/: $/, ''), sub: `${a.code}, ${fmtDate(a.appt_date, 'dayshort')}${a.all_day ? '' : ` ${fmtTime(a.start_time)}`}`, ic: 'calendar', badge: a.kind === 'service' ? a.status : null,
  })));
  take('Equipment', all('equipment').filter((e) => hit([e.code, e.brand, e.model, e.serial_no, e.location, customerName(e.customer_id)].join(' '))).map((e) => ({
    kind: 'equipment', id: e.id, title: equipLabel(e), sub: `${customerName(e.customer_id)}${e.serial_no ? `, ${e.serial_no}` : ''}`, ic: 'unit',
  })), 4);
  take('Job orders', all('jobs').filter((j) => hit([j.code, j.service_name, customerName(j.customer_id)].join(' '))).map((j) => ({
    kind: 'job', id: j.id, title: `${j.code}: ${j.service_name}`, sub: `${customerName(j.customer_id)}, ${j.status}`, ic: 'ticket',
  })), 4);
  take('Invoices', all('invoices').filter((i) => hit([i.code, customerName(i.customer_id)].join(' '))).map((i) => ({
    kind: 'invoice', id: i.id, title: `${i.code}: ${customerName(i.customer_id)}`, sub: `${money(invoiceTotals(i).total)}, ${invoiceTotals(i).status}`, ic: 'file',
  })), 4);
  take('Service requests', all('requests').filter((r) => hit([r.code, r.service_name, r.description, customerName(r.customer_id)].join(' '))).map((r) => ({
    kind: 'request', id: r.id, title: `${r.code}: ${r.service_name}`, sub: `${customerName(r.customer_id)}, ${r.status}`, ic: 'clipboard',
  })), 4);
  return out;
}

function openResult(kind, id) {
  id = Number(id);
  if (kind === 'customer') customers.openCustomerPanel(id);
  if (kind === 'appt') openAppointmentPanel(id);
  if (kind === 'equipment') equipment.openEquipmentForm(get('equipment', id));
  if (kind === 'job') jobs.openJobEditor(id);
  if (kind === 'invoice') billing.openInvoiceEditor(id);
  if (kind === 'request') requests.openRequestForm(get('requests', id));
}

function wireSearch(app) {
  const inputEl = app.querySelector('#global-search');
  const pop = app.querySelector('.gs-pop');
  const show = () => {
    const q = inputEl.value.trim();
    if (q.length < 2) {
      pop.hidden = true;
      return;
    }
    const groups = searchAll(q);
    setHTML(pop, groups.length ? html`${groups.map((g) => html`<div class="gs-group"><p class="gs-label">${g.group}${g.more > 0 ? html` <span>and ${g.more} more</span>` : ''}</p>
      ${g.list.map((r) => html`<button type="button" class="hit" data-kind="${r.kind}" data-id="${r.id}">${icon(r.ic)}<span><b>${r.title}</b><small>${r.sub}</small></span>${r.badge ? statusBadge(r.badge) : ''}</button>`)}</div>`)}`
      : html`<p class="pop-note">Nothing matches “${q}”.</p>`);
    pop.hidden = false;
  };
  inputEl.addEventListener('input', debounce(show, 120));
  inputEl.addEventListener('focus', show);
  inputEl.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') {
      pop.querySelector('.hit')?.focus();
      e.preventDefault();
    }
    if (e.key === 'Enter') {
      const first = pop.querySelector('.hit');
      if (first) first.click();
    }
    if (e.key === 'Escape') {
      pop.hidden = true;
      inputEl.blur();
    }
  });
  pop.addEventListener('keydown', (e) => {
    const items = [...pop.querySelectorAll('.hit')];
    const i = items.indexOf(document.activeElement);
    if (e.key === 'ArrowDown') { items[Math.min(items.length - 1, i + 1)]?.focus(); e.preventDefault(); }
    if (e.key === 'ArrowUp') { (i <= 0 ? inputEl : items[i - 1]).focus(); e.preventDefault(); }
    if (e.key === 'Escape') { pop.hidden = true; inputEl.focus(); }
  });
  pop.addEventListener('click', (e) => {
    const b = e.target.closest('.hit');
    if (!b) return;
    pop.hidden = true;
    inputEl.value = '';
    openResult(b.dataset.kind, b.dataset.id);
  });
  document.addEventListener('pointerdown', (e) => {
    if (!app.querySelector('.tb-search')?.contains(e.target)) pop.hidden = true;
  }, true);
}

document.addEventListener('keydown', (e) => {
  if (!shellReady || typeof e.key !== 'string') return;
  const key = e.key.toLowerCase();
  const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName) || document.activeElement?.isContentEditable;
  if (document.documentElement.classList.contains('has-overlay')) return;
  if ((e.key === '/' && !typing) || ((e.ctrlKey || e.metaKey) && key === 'k')) {
    e.preventDefault();
    root.querySelector('#global-search')?.focus();
  } else if (key === 'n' && !typing && !e.ctrlKey && !e.metaKey && !e.altKey) {
    e.preventDefault();
    openAppointmentForm({});
  }
});

// ---------------------------------------------------------------------------
// Bell
// ---------------------------------------------------------------------------

function wireBell(app) {
  const btn = app.querySelector('[data-bell]');
  const pop = app.querySelector('.bell-pop');
  let notes = [];
  const draw = () => {
    notes = computeNotifications();
    const unread = notes.filter((n) => !n.read);
    setHTML(pop, html`<div class="bell-head"><b>Notifications</b>${unread.length ? html`<button type="button" class="link" data-readall>Mark all as read</button>` : ''}</div>
      ${notes.length ? html`<ul class="bell-list">${notes.slice(0, 8).map((n, i) => html`<li><button type="button" class="bell-item ${n.read ? '' : 'is-unread'}" data-i="${i}" data-tone="${n.tone}">
        <span class="note-ico">${icon(NOTE_TYPES[n.type].icon)}</span><span><b>${n.title}</b><small>${n.body}</small></span></button></li>`)}</ul>`
        : html`<p class="pop-note">You're all caught up.</p>`}
      <a class="bell-all" href="#/notifications">See all reminders${notes.length > 8 ? ` (${notes.length})` : ''}</a>`);
  };
  const ctl = popover(btn, pop, { onOpen: draw });
  pop.addEventListener('click', async (e) => {
    const item = e.target.closest('[data-i]');
    if (item) {
      ctl.close();
      notifications.openNote(notes[Number(item.dataset.i)]);
      return;
    }
    if (e.target.closest('[data-readall]')) {
      try {
        await markNotes(notes.filter((n) => !n.read).map((n) => n.key));
        draw();
      } catch (err) {
        toastError(err);
      }
    }
    if (e.target.closest('.bell-all')) ctl.close();
  });
}

// ---------------------------------------------------------------------------
// Routing
// ---------------------------------------------------------------------------

function route({ keepScroll = false } = {}) {
  if (!db.data || !shellReadyEl()) return;
  let key = currentRoute();
  if (!ROUTES[key]) {
    key = 'dashboard';
    history.replaceState(null, '', '#/dashboard');
  }
  const main = root.querySelector('#main');
  const sheet = root.querySelector('.sheet');
  const scroll = keepScroll ? sheet.scrollTop : 0;
  cleanup?.();
  cleanup = null;
  main.dataset.route = key;
  const wasActive = root.querySelector('.sb-link.is-active');
  root.querySelectorAll('.sb-link').forEach((a) => {
    const on = a.dataset.route === key;
    a.classList.toggle('is-active', on);
    if (on) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  });
  positionGlow({ instant: !wasActive });
  document.title = `${ROUTES[key].label} · CoolFix`;
  try {
    const out = ROUTES[key].mod.render(main);
    cleanup = typeof out === 'function' ? out : null;
  } catch (err) {
    console.error(err);
    setHTML(main, html`<div class="page"><div class="empty"><span class="empty-ico">${icon('alert')}</span><p class="empty-title">This page couldn't load</p><p class="empty-body">${err.message}</p></div></div>`);
  }
  sheet.scrollTop = scroll;
  updateBadges();
}

window.addEventListener('hashchange', () => {
  closeAllLayers();
  route();
  root.querySelector('#main')?.focus({ preventScroll: true });
  openFromHash();
});

// Links from phone alerts open one record: #/dashboard?appt=12, #/requests?request=8,
// #/customers?customer=5 or #/messages?chat=5. The extra part is removed once it's used.
function openFromHash() {
  const [base, query] = location.hash.split('?');
  if (!query || !db.data) return;
  history.replaceState(null, '', base);
  const p = new URLSearchParams(query);
  const id = (k) => Number(p.get(k));
  if (p.has('appt') && get('appointments', id('appt'))) openAppointmentPanel(id('appt'));
  else if (p.has('request') && get('requests', id('request'))) requests.openRequestForm(get('requests', id('request')));
  else if (p.has('customer') && get('customers', id('customer'))) customers.openCustomerPanel(id('customer'));
  else if (p.has('chat') && get('customers', id('chat'))) messages.openConversation(id('chat'));
}

// The service worker shows phone alerts. Tapping one while CoolFix is open lands here.
function registerWorker() {
  if (!('serviceWorker' in navigator) || !window.isSecureContext) return;
  navigator.serviceWorker.register('sw.js').catch(() => { /* alerts just won't be available */ });
}
navigator.serviceWorker?.addEventListener('message', async (e) => {
  if (e.data?.type !== 'coolfix:open' || !shellReady) return;
  await resync({ announce: false }); // the alert is about something that just happened
  navigate(e.data.hash);
});

// When data changes (any save), redraw the current page in place.
onChange(() => {
  if (!shellReady) return;
  route({ keepScroll: true });
});

boot();

export { navigate, raw };
