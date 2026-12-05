// Dashboard: business numbers, the big calendar, today's agenda and what needs attention.
import { all, db, settings } from '../api.js';
import {
  html, icon, setHTML, todayISO, addDays, fmtDate, fmtTime, fmtDuration, money, plural, nowMin, toMin,
} from '../util.js';
import {
  apptHeadline, apptEnd, isOpenStatus, invoiceTotals, isLowStock, STATUS_META, KINDS, statusBadge,
} from '../model.js';
import { mountCalendar } from '../calendar.js';
import { openAppointmentPanel } from '../appointment-panel.js';
import { computeNotifications, NOTE_TYPES } from '../notify.js';
import { openNote } from './notifications.js';

function greeting() {
  const h = new Date().getHours();
  if (h < 12) return 'Good morning';
  if (h < 18) return 'Good afternoon';
  return 'Good evening';
}

export function kpis() {
  const t = todayISO();
  const month = t.slice(0, 7);
  const appts = all('appointments').filter((a) => a.kind === 'service');
  const today = appts.filter((a) => a.appt_date === t && a.status !== 'Cancelled');
  const upcoming = appts.filter((a) => a.appt_date > t && a.appt_date <= addDays(t, 7) && isOpenStatus(a.status));
  const pendingReq = all('requests').filter((r) => r.status === 'Pending');
  const ongoingJobs = all('jobs').filter((j) => j.status === 'In Progress');
  const ongoingAppts = appts.filter((a) => a.status === 'In Progress' && !a.job_id);
  const doneMonth = appts.filter((a) => a.status === 'Completed' && a.appt_date.startsWith(month));
  const revenue = all('payments').filter((p) => p.pay_date.startsWith(month)).reduce((s, p) => s + Number(p.amount), 0);
  const lastMonthKey = (() => { const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; })();
  const lastRevenue = all('payments').filter((p) => p.pay_date.startsWith(lastMonthKey)).reduce((s, p) => s + Number(p.amount), 0);
  const open = all('invoices').map((i) => ({ i, t: invoiceTotals(i) })).filter((x) => x.t.balance > 0.004);
  const outstanding = open.reduce((s, x) => s + x.t.balance, 0);
  const overdue = open.filter((x) => x.t.overdue).length;
  const low = all('inventory').filter(isLowStock);
  return {
    today, upcoming, pendingReq, ongoing: ongoingJobs.length + ongoingAppts.length, doneMonth, revenue, lastRevenue, outstanding, openCount: open.length, overdue, low,
  };
}

function todayAgenda() {
  const t = todayISO();
  const now = nowMin();
  const list = all('appointments').filter((a) => a.appt_date === t && a.status !== 'Cancelled')
    .sort((x, y) => (y.all_day - x.all_day) || x.start_time.localeCompare(y.start_time));
  if (!list.length) {
    return html`<p class="muted rail-empty">Nothing booked today. ${icon('calendar')}</p>`;
  }
  const nextId = list.find((a) => !a.all_day && a.kind === 'service' && isOpenStatus(a.status) && toMin(a.start_time) >= now)?.id;
  return html`<ol class="mini-agenda">${list.map((a) => {
    const live = a.status === 'In Progress' || (!a.all_day && toMin(a.start_time) <= now && apptEnd(a) > now && a.kind !== 'service');
    const flag = a.status === 'In Progress' ? 'Now' : a.id === nextId ? 'Next' : '';
    return html`<li><button type="button" class="ma-row ${a.status === 'Completed' ? 'is-done' : ''} ${live ? 'is-live' : ''}" data-appt="${a.id}" data-cat="${a.category || ''}" data-kind="${a.kind}">
      <span class="ma-time">${a.all_day ? 'All day' : fmtTime(a.start_time)}</span>
      <span class="ma-bar" aria-hidden="true"></span>
      <span class="ma-main"><b>${apptHeadline(a)}</b><span>${a.kind === 'service' ? a.service_name : KINDS[a.kind].label}</span></span>
      ${flag ? html`<span class="ma-flag">${flag}</span>` : a.kind === 'service' ? html`<span class="ma-st" title="${a.status}">${icon(STATUS_META[a.status].icon)}<span class="sr-only">${a.status}</span></span>` : ''}
    </button></li>`;
  })}</ol>`;
}

function attention() {
  const notes = computeNotifications().filter((n) => n.type !== 'upcoming' && n.type !== 'tomorrow');
  if (!notes.length) return html`<p class="muted rail-empty">All clear. No overdue jobs, unconfirmed bookings or low stock.</p>`;
  return html`<ul class="att-list">${notes.slice(0, 6).map((n, i) => html`<li>
    <button type="button" class="att" data-note="${i}" data-tone="${n.tone}">
      <span class="att-ico">${icon(NOTE_TYPES[n.type].icon)}</span>
      <span><b>${n.title}</b><span>${n.body}</span></span>
    </button></li>`)}</ul>
    ${notes.length > 6 ? html`<a class="link rail-more" href="#/notifications">See all ${notes.length} reminders</a>` : ''}`;
}

export function render(host) {
  const k = kpis();
  const s = settings();
  const t = todayISO();
  const owner = db.data.owner;
  const first = (owner?.name || '').split(' ')[0];
  const openToday = k.today.filter((a) => isOpenStatus(a.status));
  const next = openToday.filter((a) => toMin(a.start_time) >= nowMin()).sort((x, y) => x.start_time.localeCompare(y.start_time))[0];
  const bookedToday = k.today.reduce((sum, a) => sum + a.duration_mins + (a.travel_mins || 0), 0);

  const tiles = [
    { href: '#/daily', label: 'Today\'s appointments', value: k.today.length, sub: k.today.length ? `${k.today.filter((a) => a.status === 'Completed').length} done, ${fmtDuration(bookedToday)} booked` : 'Nothing booked' },
    { href: '#/calendar', label: 'Upcoming (7 days)', value: k.upcoming.length, sub: k.upcoming.length ? `Next on ${fmtDate(k.upcoming.sort((a, b) => (a.appt_date + a.start_time).localeCompare(b.appt_date + b.start_time))[0].appt_date, 'dayshort')}` : 'Nothing booked' },
    { href: '#/requests', label: 'Pending requests', value: k.pendingReq.length, sub: k.pendingReq.length ? 'Not scheduled yet' : 'All scheduled', tone: k.pendingReq.length ? 'warn' : '' },
    { href: '#/jobs', label: 'Ongoing jobs', value: k.ongoing, sub: 'In progress now' },
    { href: '#/reports', label: 'Completed this month', value: k.doneMonth.length, sub: `Since ${fmtDate(t.slice(0, 8) + '01', 'short')}` },
    { href: '#/payments', label: 'Revenue this month', value: money(k.revenue, { cents: false }), sub: `${money(k.lastRevenue, { cents: false })} last month`, money: true },
    { href: '#/billing', label: 'Outstanding payments', value: money(k.outstanding, { cents: false }), sub: `${plural(k.openCount, 'invoice')}${k.overdue ? `, ${k.overdue} overdue` : ''}`, tone: k.overdue ? 'bad' : '', money: true },
    { href: '#/inventory', label: 'Low-stock items', value: k.low.length, sub: k.low.length ? 'Time to reorder' : 'Stock is fine', title: k.low.map((i) => `${i.name}: ${Number(i.qty)} ${i.unit} left`).join('; '), tone: k.low.length ? 'warn' : '' },
  ];

  setHTML(host, html`<div class="page page-dash">
    <header class="dash-head">
      <div>
        <h1>${greeting()}${first ? `, ${first}` : ''}</h1>
        <p class="page-sub">${fmtDate(t, 'long')}. ${openToday.length
          ? `${plural(openToday.length, 'job')} still to do${next ? `, next at ${fmtTime(next.start_time)} for ${apptHeadline(next)}` : ''}.`
          : k.today.length ? 'All of today\'s jobs are done.' : 'No jobs booked today.'}</p>
      </div>
    </header>
    <section class="kpis" aria-label="Business at a glance">
      ${tiles.map((x) => html`<a class="kpi ${x.money ? 'is-money' : ''}" href="${x.href}" data-tone="${x.tone || ''}" title="${x.title || ''}">
        <span class="kpi-label">${x.label}</span>
        <span class="kpi-val">${x.value}</span>
        <span class="kpi-sub">${x.sub}</span>
      </a>`)}
    </section>
    <div class="dash-main">
      <div class="dash-cal" data-cal-host></div>
      <aside class="dash-rail" aria-label="Today and reminders">
        <section class="rail-sec">
          <div class="rail-head"><h2>Today</h2><a class="link" href="#/daily">Daily schedule</a></div>
          ${todayAgenda()}
        </section>
        <section class="rail-sec">
          <div class="rail-head"><h2>Needs attention</h2><a class="link" href="#/notifications">All reminders</a></div>
          ${attention()}
        </section>
        <section class="rail-sec rail-hours">
          <p>${icon('clock')}Work hours ${fmtTime(s.work_start)} to ${fmtTime(s.work_end)}, ${(s.work_days || []).length} days a week</p>
        </section>
      </aside>
    </div>
  </div>`);

  const notes = computeNotifications().filter((n) => n.type !== 'upcoming' && n.type !== 'tomorrow');
  host.querySelector('.dash-rail').addEventListener('click', (e) => {
    const a = e.target.closest('[data-appt]');
    if (a) openAppointmentPanel(Number(a.dataset.appt));
    const n = e.target.closest('[data-note]');
    if (n) openNote(notes[Number(n.dataset.note)]);
  });
  return mountCalendar(host.querySelector('[data-cal-host]'), { key: 'dash' });
}

export { statusBadge };
